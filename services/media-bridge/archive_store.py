from contextlib import closing

from botocore.exceptions import ClientError

from media_archive import MAX_FILES, MAX_ZIP, InvalidArchive, ObjectOperationError, check, media_key, media_type, safe_metadata, stream_hash


def response_status(error):
    return error.response.get('ResponseMetadata', {}).get('HTTPStatusCode')


class ArchiveStore:
    def __init__(self, client, bucket):
        self.s3 = client
        self.bucket = bucket
        self.archive_bucket = bucket + '-archives'

    def initialize(self):
        try:
            self.s3.head_bucket(Bucket=self.archive_bucket)
        except ClientError as error:
            if response_status(error) != 404:
                raise
            self.s3.create_bucket(Bucket=self.archive_bucket)

    def list(self, options):
        if 'keys' in options:
            return [{'Key': key, 'Size': obj['ContentLength'], 'ETag': obj['ETag']}
                    for key in options['keys'] for obj in [self.s3.head_object(Bucket=self.bucket, Key=key)]]
        objects = []
        paginator = self.s3.get_paginator('list_objects_v2')
        for page in paginator.paginate(Bucket=self.bucket, Prefix=options.get('prefix', '')):
            for item in page.get('Contents', []):
                if media_key(item['Key']) and ('type' not in options or media_type(item['Key']) == options['type']):
                    check(len(objects) < MAX_FILES, 'Too many media objects. Choose a smaller scope.')
                    objects.append(item)
        return objects

    def read(self, key, etag=None):
        condition = {'IfMatch': etag} if etag else {}
        response = self.s3.get_object(Bucket=self.bucket, Key=key, **condition)
        if etag and response['ETag'] != etag:
            response['Body'].close()
            raise InvalidArchive('Media changed while exporting')
        return response

    def compare(self, entry):
        try:
            response = self.read(entry['key'])
        except ClientError as error:
            if response_status(error) == 404:
                return 'new'
            raise ObjectOperationError('Could not check existing object') from error
        with closing(response['Body']) as body:
            if response['ContentLength'] != entry['size']:
                return 'conflict'
            size, digest = stream_hash(body, limit=entry['size'])
        same = (size == entry['size'] and digest == entry['sha256']
                and response['ContentType'] == entry['contentType']
                and safe_metadata(response.get('Metadata', {})) == entry['s3Metadata'])
        return 'existing' if same else 'conflict'

    def restore(self, entry, source):
        try:
            self.s3.put_object(Bucket=self.bucket, Key=entry['key'], Body=source,
                               ContentLength=entry['size'], ContentType=entry['contentType'],
                               Metadata=entry['s3Metadata'], IfNoneMatch='*')
        except ClientError as error:
            if response_status(error) == 412:
                result = self.compare(entry)
                return result if result != 'new' else 'failed'
            raise ObjectOperationError('Could not restore object') from error
        return 'imported' if self.compare(entry) == 'existing' else 'failed'

    def save_artifact(self, key, payload, size):
        payload.seek(0)
        original = stream_hash(payload, limit=MAX_ZIP)
        payload.seek(0)
        self.s3.put_object(Bucket=self.archive_bucket, Key=key, Body=payload, ContentLength=size, ContentType='application/zip')
        with closing(self.artifact(key)['Body']) as body:
            if stream_hash(body, limit=size) != original:
                raise RuntimeError('Archive storage verification failed')

    def artifact(self, key):
        return self.s3.get_object(Bucket=self.archive_bucket, Key=key)

    def load_artifact(self, key, target):
        with closing(self.artifact(key)['Body']) as body:
            stream_hash(body, target, MAX_ZIP)
        target.seek(0)

    def append_part(self, key, target, size):
        with closing(self.artifact(key)['Body']) as body:
            actual, _ = stream_hash(body, target, size)
        check(actual == size, 'Incomplete archive part')

    def delete_artifact(self, key):
        self.s3.delete_object(Bucket=self.archive_bucket, Key=key)
