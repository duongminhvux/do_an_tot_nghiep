from asyncio import Semaphore
from contextlib import closing
from math import ceil
from tempfile import TemporaryFile
from urllib.parse import unquote
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

from archive_jobs import FIELDS, artifact_key, connect, create, part_key
from media_archive import MAX_ZIP, UPLOAD_PART, InvalidArchive, scope_options


def archive_routes(store, verify):
    router = APIRouter(prefix='/archives')
    upload_slots = Semaphore(2)

    def owner(request):
        verify(request)
        value = request.headers.get('x-archive-owner')
        if not value:
            raise HTTPException(403)
        return value

    @router.get('/jobs')
    def list_jobs(kind: str, request: Request, offset: int = 0):
        owner_id = owner(request)
        with connect() as db:
            return db.execute(f'''SELECT {FIELDS} FROM media_archive_jobs WHERE owner_id=%s AND kind=%s
                                  ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET %s''',
                              (owner_id, kind, max(0, min(offset, 100000)))).fetchall()

    @router.get('/jobs/{job_id}')
    def job(job_id: UUID, kind: str, request: Request):
        owner_id = owner(request)
        with connect() as db:
            result = db.execute(f'SELECT {FIELDS} FROM media_archive_jobs WHERE id=%s AND owner_id=%s AND kind=%s',
                                (job_id, owner_id, kind)).fetchone()
        if not result:
            raise HTTPException(404, 'Job not found')
        return result

    @router.post('/export')
    def export_job(data: dict, request: Request):
        owner_id = owner(request)
        try:
            options = scope_options(data)
        except InvalidArchive as error:
            raise HTTPException(400, str(error)) from error
        with connect() as db:
            return create(db, owner_id, unquote(request.headers.get('x-archive-name', owner_id)), 'export', options)

    @router.post('/estimate')
    def estimate(data: dict, request: Request):
        owner(request)
        try:
            options = scope_options(data)
            if len(options.get('keys', [])) > 20:
                raise InvalidArchive('Estimate is available for up to 20 selected files')
            objects = store.list(options)
        except InvalidArchive as error:
            raise HTTPException(400, str(error)) from error
        return {'files': len(objects), 'bytes': sum(obj['Size'] for obj in objects)}

    @router.post('/import')
    async def upload(request: Request):
        owner_id = owner(request)
        def stage(payload, size):
            store.initialize()
            with connect() as db:
                created = create(db, owner_id, unquote(request.headers.get('x-archive-name', owner_id)), 'import', {'scope': 'archive'})
                job_id = created['id']
                store.save_artifact(artifact_key(job_id, 'import'), payload, size)
                return db.execute(f"""UPDATE media_archive_jobs SET status='QUEUED' WHERE id=%s AND status='UPLOADING'
                    AND expires_at>now() RETURNING {FIELDS}""", (job_id,)).fetchone()

        return await receive_upload(request, stage, UPLOAD_PART)

    @router.post('/multipart')
    def start_multipart(data: dict, request: Request):
        owner_id = owner(request)
        size = data.get('size')
        if type(size) is not int or not UPLOAD_PART < size <= MAX_ZIP:
            raise HTTPException(400, 'Invalid archive size')
        with connect() as db:
            return create(db, owner_id, unquote(request.headers.get('x-archive-name', owner_id)), 'import',
                          {'scope': 'archive', 'archiveSize': size, 'parts': ceil(size / UPLOAD_PART), 'uploadedParts': []})

    @router.put('/multipart/{job_id}/{index}')
    async def upload_part(job_id: UUID, index: int, request: Request):
        owner_id = owner(request)
        if not 0 <= index < ceil(MAX_ZIP / UPLOAD_PART):
            raise HTTPException(400, 'Invalid archive part')

        def stage(payload, size):
            with connect() as db, db.transaction():
                job = db.execute("""SELECT status, scope FROM media_archive_jobs WHERE id=%s AND owner_id=%s
                      AND kind='import' AND expires_at>now() FOR UPDATE""", (job_id, owner_id)).fetchone()
                if not job or index >= job['scope'].get('parts', 0):
                    raise HTTPException(404, 'Archive upload is unavailable')
                scope = job['scope']
                uploaded = scope['uploadedParts']
                if index not in uploaded:
                    expected = min(UPLOAD_PART, scope['archiveSize'] - index * UPLOAD_PART)
                    if job['status'] != 'UPLOADING' or size != expected:
                        raise HTTPException(400, 'Incomplete archive part')
                    store.initialize()
                    store.save_artifact(part_key(job_id, index), payload, size)
                    uploaded.append(index)
                if job['status'] != 'UPLOADING':
                    return db.execute(f'SELECT {FIELDS} FROM media_archive_jobs WHERE id=%s', (job_id,)).fetchone()
                return db.execute(f"""UPDATE media_archive_jobs SET scope=jsonb_set(scope,'{{uploadedParts}}',to_jsonb(%s::integer[])),
                   status=%s WHERE id=%s RETURNING {FIELDS}""",
                    (uploaded, 'QUEUED' if len(uploaded) == scope['parts'] else 'UPLOADING', job_id)).fetchone()

        return await receive_upload(request, stage, UPLOAD_PART)

    async def receive_upload(request, stage, limit):
        if request.headers.get('content-type') != 'application/zip':
            raise HTTPException(415, 'ZIP required')
        if upload_slots.locked():
            raise HTTPException(429, 'Too many concurrent uploads')
        async with upload_slots:
            with TemporaryFile() as payload:
                size = 0
                async for block in request.stream():
                    size += len(block)
                    if size > limit:
                        raise HTTPException(413, 'Archive part exceeds 64 MiB')
                    await run_in_threadpool(payload.write, block)
                if not size:
                    raise HTTPException(400, 'Empty ZIP')
                return await run_in_threadpool(stage, payload, size)

    @router.post('/confirm/{job_id}')
    def confirm(job_id: UUID, request: Request):
        owner_id = owner(request)
        with connect() as db:
            result = db.execute(f"""UPDATE media_archive_jobs SET status='QUEUED', phase='import', attempts=0
                WHERE id=%s AND owner_id=%s AND kind='import' AND status='PREVIEW' AND expires_at>now()
                RETURNING {FIELDS}""", (job_id, owner_id)).fetchone()
        if not result:
            raise HTTPException(409, 'Preview is unavailable or already confirmed')
        return result

    @router.get('/download/{job_id}')
    def download(job_id: UUID, request: Request):
        owner_id = owner(request)
        with connect() as db:
            result = db.execute("""SELECT id FROM media_archive_jobs WHERE id=%s AND owner_id=%s AND kind='export'
                AND status='COMPLETED' AND expires_at>now() AND NOT artifact_deleted""", (job_id, owner_id)).fetchone()
        if not result:
            raise HTTPException(404, 'Archive is unavailable')
        obj = store.artifact(artifact_key(job_id, 'export'))

        def stream():
            with closing(obj['Body']) as body:
                yield from body.iter_chunks(1024 * 1024)

        return StreamingResponse(stream(), media_type='application/zip',
                                 headers={'Content-Length': str(obj['ContentLength'])})

    return router
