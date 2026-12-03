import logging
import os
import time
from tempfile import TemporaryFile
from zipfile import BadZipFile

import pika
from botocore.exceptions import ClientError
from psycopg.types.json import Jsonb

from app import archive_store
from archive_jobs import TTL, artifact_key, connect, part_key
from archive_store import response_status
from media_archive import UPLOAD_PART, InvalidArchive, InvalidMetadata, export_archive, import_archive

QUEUE = 'media.archives.v1'
MAX_ATTEMPTS = 3
LOGGER = logging.getLogger('media-archive')


def next_job(db, channel):
    # PostgreSQL is the durable outbox. A crash between publish and claim may
    # leave duplicate messages, which the conditional claim safely discards.
    queued = db.execute("""SELECT id FROM media_archive_jobs WHERE status='QUEUED' AND expires_at>now()
                           ORDER BY created_at LIMIT 1""").fetchone()
    if queued:
        channel.basic_publish('', QUEUE, str(queued['id']).encode(),
                              pika.BasicProperties(delivery_mode=2), mandatory=True)
    delivery, _, body = channel.basic_get(QUEUE)
    if not delivery:
        return None
    job = db.execute("""UPDATE media_archive_jobs SET status='RUNNING', attempts=attempts+1, error=NULL
                         WHERE id=%s AND status='QUEUED' AND expires_at>now() RETURNING *""",
                     (body.decode(),)).fetchone()
    channel.basic_ack(delivery.delivery_tag)
    return job


def cleanup(db):
    db.execute("""UPDATE media_archive_jobs SET status='FAILED', error='Archive expired'
                  WHERE expires_at<=now() AND status IN ('UPLOADING','QUEUED','PREVIEW')""")
    expired = db.execute("""SELECT id, kind, scope FROM media_archive_jobs
                            WHERE expires_at<=now() AND NOT artifact_deleted AND status<>'RUNNING' LIMIT 25""").fetchall()
    for job in expired:
        if job['scope'].get('parts'):
            for index in range(job['scope']['parts']):
                archive_store.delete_artifact(part_key(job['id'], index))
        else:
            archive_store.delete_artifact(artifact_key(job['id'], job['kind']))
        db.execute('UPDATE media_archive_jobs SET artifact_deleted=true WHERE id=%s', (job['id'],))


def execute(db, job):
    job_id, phase = job['id'], job['phase']
    key = artifact_key(job_id, job['kind'])
    last_report = 0

    def report(progress):
        nonlocal last_report
        now = time.monotonic()
        if now - last_report >= 1 or progress['processed'] == progress['total']:
            db.execute('UPDATE media_archive_jobs SET progress=%s WHERE id=%s', (Jsonb(progress), job_id))
            last_report = now

    def record(object_key, result):
        db.execute('INSERT INTO media_archive_results (job_id, object_key, result) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING',
                   (job_id, object_key, result))

    def failure(message, retry=False):
        status = 'QUEUED' if retry and job['attempts'] < MAX_ATTEMPTS else 'FAILED'
        db.execute('UPDATE media_archive_jobs SET status=%s, error=%s WHERE id=%s', (status, message, job_id))

    try:
        with TemporaryFile() as payload:
            if phase == 'export':
                progress = export_archive(archive_store, job['scope'], payload, report)
                archive_store.save_artifact(key, payload, payload.tell())
            else:
                parts = job['scope'].get('parts', 0)
                if parts:
                    for index in range(parts):
                        archive_store.append_part(part_key(job_id, index), payload,
                                                  min(UPLOAD_PART, job['scope']['archiveSize'] - index * UPLOAD_PART))
                    payload.seek(0)
                else:
                    archive_store.load_artifact(key, payload)
                previous = {row['object_key']: row['result'] for row in db.execute(
                    'SELECT object_key, result FROM media_archive_results WHERE job_id=%s', (job_id,))}
                progress = import_archive(archive_store, payload, phase == 'preview', report, previous, record,
                                          continue_on_error=phase == 'import' and job['attempts'] >= MAX_ATTEMPTS)
        status = 'PREVIEW' if phase == 'preview' else 'COMPLETED'
        db.execute("""UPDATE media_archive_jobs SET status=%s, progress=%s, error=NULL,
                      expires_at=CASE WHEN kind='export' THEN now() + %s * interval '1 hour' ELSE expires_at END
                      WHERE id=%s""", (status, Jsonb(progress), TTL, job_id))
    except InvalidMetadata as error:
        db.execute("UPDATE media_archive_jobs SET progress=progress || '{\"invalidMetadata\":1}'::jsonb WHERE id=%s", (job_id,))
        failure(str(error))
    except InvalidArchive as error:
        failure(str(error))
    except (BadZipFile, ValueError, NotImplementedError, RuntimeError) as error:
        LOGGER.warning('Archive %s failed validation: %s', job_id, type(error).__name__)
        failure('Invalid or unsupported ZIP' if phase != 'export' else 'Archive could not be verified')
    except ClientError as error:
        status = response_status(error)
        if phase == 'export' and status in {404, 412}:
            failure('Media changed or disappeared while exporting')
        else:
            LOGGER.warning('Archive %s storage operation failed (%s)', job_id, status)
            failure('Object storage operation failed', retry=True)
    except Exception as error:
        LOGGER.warning('Archive %s processing failed: %s', job_id, type(error).__name__)
        failure('Archive processing failed', retry=True)


def run():
    logging.basicConfig(level=logging.INFO)
    logging.getLogger('pika').setLevel(logging.WARNING)
    while True:
        try:
            with connect() as db:
                if not db.execute('SELECT pg_try_advisory_lock(731024024) AS locked').fetchone()['locked']:
                    time.sleep(5)
                    continue
                archive_store.initialize()
                db.execute("""UPDATE media_archive_jobs SET status=CASE WHEN attempts<%s THEN 'QUEUED' ELSE 'FAILED' END,
                              error='Interrupted archive job' WHERE status='RUNNING'""", (MAX_ATTEMPTS,))
                next_cleanup = 0
                while True:
                    with pika.BlockingConnection(pika.URLParameters(os.environ['RABBITMQ_URL'])) as mq:
                        channel = mq.channel()
                        channel.queue_declare(queue=QUEUE, durable=True)
                        channel.confirm_delivery()
                        while True:
                            now = time.monotonic()
                            if now >= next_cleanup:
                                cleanup(db)
                                next_cleanup = now + 60
                            job = next_job(db, channel)
                            if job:
                                break
                            mq.process_data_events(time_limit=3)
                    execute(db, job)
        except Exception as error:
            LOGGER.warning('Archive worker waiting for dependencies: %s', type(error).__name__)
            time.sleep(5)


if __name__ == '__main__':
    run()
