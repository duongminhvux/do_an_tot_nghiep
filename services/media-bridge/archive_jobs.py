import os
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

TTL = max(1, min(168, int(os.getenv('MEDIA_ARCHIVE_TTL_HOURS', '24'))))
FIELDS = """id, owner_name AS "ownerName", kind, status, scope - 'keys' AS scope,
            created_at AS "createdAt", expires_at AS "expiresAt", progress, error"""


def connect():
    return psycopg.connect(connect_timeout=5, row_factory=dict_row, autocommit=True)


def create(db, owner, name, kind, scope):
    return db.execute(f'''INSERT INTO media_archive_jobs (id, owner_id, owner_name, kind, phase, status, scope, expires_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,now() + %s * interval '1 hour') RETURNING {FIELDS}''',
        (uuid4(), owner, name, kind, 'export' if kind == 'export' else 'preview',
         'QUEUED' if kind == 'export' else 'UPLOADING', Jsonb(scope), TTL)).fetchone()


def artifact_key(job_id, kind):
    return f"{'exports' if kind == 'export' else 'stage'}/{job_id}.zip"


def part_key(job_id, index):
    return f'stage/{job_id}/{index}.part'
