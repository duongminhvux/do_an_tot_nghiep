import io
import warnings
import unittest
from zipfile import ZipFile, ZipInfo

from media_archive import InvalidArchive, ObjectOperationError, export_archive, import_archive, scope_options

PNG = b'\x89PNG\r\n\x1a\n image'
WAV = b'RIFF\x10\x00\x00\x00WAVE audio'


class MemoryStorage:
    def __init__(self):
        self.data = {}

    def read(self, key, _etag):
        content, mime, metadata = self.data[key]
        return {'Body': io.BytesIO(content), 'ContentType': mime, 'Metadata': metadata}


class MediaArchiveTest(unittest.TestCase):
    def setUp(self):
        self.source = MemoryStorage()
        self.source.data = {
            'uploads/photos/one.png': (PNG, 'image/png', {'original-name': 'one.png', 'access-token': 'secret'}),
            'vocab/word/one.wav': (WAV, 'audio/x-wav', {}),
        }
        self.source.list = lambda options: [
            {'Key': key, 'ETag': 'fixture', 'Size': len(self.source.data[key][0])}
            for key in options.get('keys', self.source.data)
        ]
        self.target = MemoryStorage()
        self.target.compare = lambda item: (
            'new' if item['key'] not in self.target.data
            else 'existing' if self.target.data[item['key']] == (self.source.data[item['key']][0], item['contentType'], item['s3Metadata'])
            else 'conflict'
        )

        def restore(entry, source):
            self.target.data.setdefault(entry['key'], (source.read(), entry['contentType'], entry['s3Metadata']))
            return 'imported'

        self.target.restore = restore

    def archive(self, **options):
        payload = io.BytesIO()
        export_archive(self.source, scope_options(options), payload, lambda _: None)
        return payload

    def run_import(self, payload, preview=False, previous=None):
        return import_archive(self.target, payload, preview, lambda _: None, previous or {}, lambda *_: None)

    def test_round_trip_preserves_bytes_and_safe_metadata(self):
        payload = self.archive(scope='all')
        self.assertEqual(self.run_import(payload, preview=True)['new'], 2)
        self.assertFalse(self.target.data)
        self.assertEqual(self.run_import(payload)['imported'], 2)
        self.assertEqual(self.target.data['uploads/photos/one.png'], (PNG, 'image/png', {'original-name': 'one.png'}))
        self.assertEqual(self.target.data['vocab/word/one.wav'][0], WAV)
        self.assertEqual(self.run_import(payload)['existing'], 2)
        self.assertEqual(self.run_import(payload, previous={'vocab/word/one.wav': 'imported'})['imported'], 1)

    def test_selected_filters_and_conflicts(self):
        key = 'uploads/photos/one.png'
        for scope in ('selected', 'filter'):
            payload = self.archive(scope=scope, keys=[key, key])
            self.target.data[key] = (b'different', 'image/png', {})
            self.assertEqual(self.run_import(payload)['conflict'], 1)
            self.assertEqual(self.target.data[key][0], b'different')

    def test_rejects_unsafe_entries_and_checksums_before_writing(self):
        original = self.archive(scope='all')
        for mode in ('path', 'duplicate', 'symlink', 'checksum'):
            with self.subTest(mode=mode), warnings.catch_warnings():
                warnings.simplefilter('ignore', UserWarning)
                damaged = io.BytesIO()
                with ZipFile(original) as source, ZipFile(damaged, 'w') as archive:
                    for name in source.namelist():
                        content = source.read(name)
                        archive.writestr(name, content + b'!' if name == 'checksums.sha256' and mode == 'checksum' else content)
                    if mode == 'path':
                        archive.writestr('../outside', b'x')
                    elif mode == 'duplicate':
                        archive.writestr('manifest.json', b'{}')
                    elif mode == 'symlink':
                        link = ZipInfo('objects/000002')
                        link.create_system = 3
                        link.external_attr = 0o120777 << 16
                        archive.writestr(link, b'../outside')
                with self.assertRaises(InvalidArchive):
                    self.run_import(damaged)
                self.assertFalse(self.target.data)

    def test_records_failed_object_and_continues_on_final_attempt(self):
        payload = self.archive(scope='all')
        compare = self.target.compare

        def unavailable(entry):
            if entry['key'].endswith('.png'):
                raise ObjectOperationError('Unavailable')
            return compare(entry)

        self.target.compare = unavailable
        results = {}
        progress = import_archive(self.target, payload, False, lambda _: None, {}, results.__setitem__,
                                  continue_on_error=True)
        self.assertEqual(progress['failed'], 1)
        self.assertEqual(progress['imported'], 1)
        self.assertEqual(results['uploads/photos/one.png'], 'failed')


if __name__ == '__main__':
    unittest.main()
