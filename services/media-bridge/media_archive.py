"""Versioned Media archive format, shared by the archive worker and its tests."""
import hashlib
import json
import mimetypes
import re
import stat
import struct
from contextlib import closing
from datetime import datetime, timezone
from tempfile import TemporaryFile
from zipfile import ZIP_STORED, ZipFile

CHUNK = 1024 * 1024
MAX_ZIP = 256 * CHUNK
MAX_TOTAL = 248 * CHUNK
UPLOAD_PART = 64 * CHUNK
MAX_FILES = 4000
MAX_INDEX = 3 * CHUNK
ROOTS = {'uploads', 'vocab', 'toeic', 'dictation', 'pdf-ai'}
TYPES = {'image', 'audio', 'video', 'document', 'other'}
ACTIVE = {'svg', 'svgz', 'html', 'htm', 'xhtml', 'xml', 'js', 'mjs', 'css', 'swf', 'exe', 'dll', 'bat', 'cmd', 'ps1', 'sh'}
METADATA_KEY = re.compile(r'[a-z0-9][a-z0-9_.-]{0,63}')
SENSITIVE = re.compile(r'token|secret|password|credential|authorization|cookie|signature|api[-_]?key|access[-_]?key', re.I)


class InvalidArchive(ValueError):
    pass


class InvalidMetadata(InvalidArchive):
    pass


class ObjectOperationError(Exception):
    pass


def check(condition, message):
    if not condition:
        raise InvalidArchive(message)


def media_key(key):
    return (isinstance(key, str) and 0 < len(key.encode('utf-8', 'replace')) <= 1024
            and '/' in key and key.split('/')[0] in ROOTS and not re.search(r'[\x00-\x1f\x7f\\%?:#\ud800-\udfff]', key)
            and all(part and part not in {'.', '..'} for part in key.split('/')))


def media_type(key):
    mime = mimetypes.guess_type(key)[0] or 'application/octet-stream'
    category = mime.split('/')[0]
    if category not in {'image', 'audio', 'video'}:
        document = mime.startswith('text/') or mime in {'application/pdf', 'application/rtf', 'application/msword'}
        document = document or 'officedocument' in mime or 'application/vnd.ms-' in mime
        category = 'document' if document else 'other'
    return category


def scope_options(data):
    check(isinstance(data, dict), 'Invalid export request')
    scope = data.get('scope')
    check(scope in ['all', 'filter', 'selected', 'type', 'prefix'], 'Invalid export scope')
    check(data.get('includeMetadata') is not True, 'There is no standalone Media metadata registry')
    options = {'scope': scope}
    if scope in {'filter', 'selected'}:
        keys = data.get('keys')
        check(isinstance(keys, list) and 0 < len(keys) <= MAX_FILES and all(map(media_key, keys)), 'Invalid or empty file selection')
        options['keys'] = list(dict.fromkeys(keys))
    if scope == 'type':
        check(data.get('type') in list(TYPES), 'Invalid media type')
        options['type'] = data['type']
    if scope == 'prefix':
        prefix = data.get('prefix')
        check(isinstance(prefix, str) and media_key(prefix.rstrip('/') + '/object'), 'Invalid media folder')
        options['prefix'] = prefix.rstrip('/') + '/'
    return options


def stream_hash(source, target=None, limit=MAX_TOTAL):
    digest = hashlib.sha256()
    size = 0
    while block := source.read(CHUNK):
        size += len(block)
        check(size <= limit, 'Object exceeds declared size or archive limit')
        digest.update(block)
        if target is not None:
            target.write(block)
    return size, digest.hexdigest()


def safe_metadata(values):
    return {key: value for key, value in values.items()
            if isinstance(key, str) and METADATA_KEY.fullmatch(key) and not SENSITIVE.search(key)
            and isinstance(value, str) and value.isascii() and value.isprintable()
            and len(value) <= 2048 and not re.search(r'https?://|bearer\s', value, re.I)}


def checksum_index(entries):
    return ''.join(f"{entry['sha256']}  {entry['path']}\n" for entry in entries).encode()


def check_zip_index(source):
    """Bound the central directory before ZipFile allocates its entry objects."""
    size = source.seek(0, 2)
    start = max(0, size - 65557)
    source.seek(start)
    tail = source.read()
    index = tail.rfind(b'PK\x05\x06')
    check(index >= 0 and len(tail) - index >= 22, 'Invalid ZIP directory')
    _, disk, directory_disk, on_disk, count, length, offset, comment = struct.unpack_from('<4s4H2IH', tail, index)
    check(index + 22 + comment == len(tail) and disk == directory_disk == 0 and on_disk == count,
          'Invalid or split ZIP directory')
    if count == 65535 or length == 4294967295 or offset == 4294967295:
        check(start + index >= 20, 'Invalid ZIP64 directory')
        source.seek(start + index - 20)
        magic, disk, position, disks = struct.unpack('<4sIQI', source.read(20))
        check(magic == b'PK\x06\x07' and disk == 0 and disks == 1 and position + 56 <= start + index - 20,
              'Invalid ZIP64 locator')
        source.seek(position)
        magic, _, _, _, disk, directory_disk, on_disk, count, length, offset = struct.unpack('<4sQ2H2I4Q', source.read(56))
        check(magic == b'PK\x06\x06' and disk == directory_disk == 0 and on_disk == count, 'Invalid ZIP64 directory')
    check(2 <= count <= MAX_FILES + 3 and length <= MAX_INDEX and offset + length <= size, 'ZIP directory exceeds limits')


def json_bytes(value):
    payload = json.dumps(value, ensure_ascii=True, separators=(',', ':')).encode()
    check(len(payload) <= MAX_INDEX, 'Manifest exceeds size limit')
    return payload


def export_archive(store, options, target, report):
    objects = store.list(options)
    total = sum(obj['Size'] for obj in objects)
    check(total <= MAX_TOTAL, 'Export exceeds the ZIP size limit. Choose a smaller scope.')
    progress = {'total': len(objects), 'bytes': total, 'processed': 0}
    report(progress)
    entries = []
    with ZipFile(target, 'w', compression=ZIP_STORED, allowZip64=True) as archive:
        for index, obj in enumerate(objects):
            key = obj['Key']
            path = f'objects/{index:06d}'
            response = store.read(key, obj['ETag'])
            with closing(response['Body']) as source, archive.open(path, 'w', force_zip64=True) as output:
                size, digest = stream_hash(source, output, obj['Size'])
            check(size == obj['Size'], 'Media changed while exporting')
            entry = {'key': key, 'path': path, 'contentType': response['ContentType'], 'size': size, 'sha256': digest,
                     's3Metadata': safe_metadata(response.get('Metadata', {}))}
            entries.append(entry)
            report({**progress, 'processed': index + 1})
        manifest = {'version': 1, 'exportedAt': datetime.now(timezone.utc).isoformat(),
                    'scope': {key: value for key, value in options.items() if key != 'keys'},
                    'objectCount': len(entries), 'totalBytes': total, 'objects': entries}
        archive.writestr('manifest.json', json_bytes(manifest))
        archive.writestr('checksums.sha256', checksum_index(entries))
    check(target.tell() <= MAX_ZIP, 'Export exceeds the ZIP size limit')
    return {**progress, 'processed': len(entries)}


def verify_mime(key, content_type, header):
    ext = key.rsplit('.', 1)[-1].lower()
    declared = content_type.split(';')[0].strip().lower()
    guessed = mimetypes.guess_type(key)[0] or 'application/octet-stream'
    check(ext not in ACTIVE and not declared.startswith(('text/html', 'application/xhtml', 'image/svg')),
          'Active content is forbidden')
    check(not header.lstrip(b'\xef\xbb\xbf \t\r\n').lower().startswith((b'<', b'#!')),
          'Unexpected active content')
    check(declared in {guessed, 'application/octet-stream'} or declared in {
        'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/m4a', 'audio/x-m4a', 'video/quicktime',
    } and media_type(key) in {'audio', 'video'}, 'MIME type and file extension disagree')
    signatures = {
        'png': (b'\x89PNG\r\n\x1a\n',), 'jpeg': (b'\xff\xd8\xff',), 'jpg': (b'\xff\xd8\xff',),
        'gif': (b'GIF87a', b'GIF89a'), 'bmp': (b'BM',), 'ogg': (b'OggS',), 'opus': (b'OggS',),
        'flac': (b'fLaC',), 'webm': (b'\x1a\x45\xdf\xa3',), 'pdf': (b'%PDF-',),
        'docx': (b'PK\x03\x04',), 'mp3': (b'ID3',), 'aac': (),
    }
    if ext in {'wav', 'webp'}:
        valid = header.startswith(b'RIFF') and header[8:12] == (b'WAVE' if ext == 'wav' else b'WEBP')
    elif ext in {'mp4', 'm4a', 'mov', 'avif'}:
        valid = header[4:8] == b'ftyp'
    elif ext in {'mp3', 'aac'}:
        valid = header.startswith(signatures[ext]) or (len(header) > 1 and header[0] == 255 and header[1] & 224 == 224)
    elif ext in signatures:
        valid = header.startswith(signatures[ext])
    else:
        valid = media_type(key) not in {'image', 'audio', 'video'}
    check(valid, 'Media signature does not match the file type')


def inspect_archive(archive):
    infos = archive.infolist()
    check(2 <= len(infos) <= MAX_FILES + 3, 'Too many ZIP entries')
    names = set()
    for info in infos:
        name = info.filename
        mode = stat.S_IFMT(info.external_attr >> 16)
        check(name == info.orig_filename and name not in names and mode in {0, stat.S_IFREG}
              and not info.flag_bits & 1 and not info.is_dir(), 'Duplicate, encrypted or special ZIP entry')
        check(name in {'manifest.json', 'metadata.json', 'checksums.sha256'} or re.fullmatch(r'objects/[0-9]{6}', name),
              'Invalid ZIP path')
        check(info.file_size <= max(CHUNK, info.compress_size * 200), 'Excessive ZIP compression ratio')
        if not name.startswith('objects/'):
            check(info.file_size <= MAX_INDEX, 'Archive index exceeds size limit')
        names.add(name)
    check({'manifest.json', 'checksums.sha256'} <= names, 'Missing manifest or checksum file')
    check(sum(info.file_size for info in infos) <= MAX_TOTAL + 3 * MAX_INDEX, 'Expanded ZIP exceeds size limit')
    if 'metadata.json' in names:
        raise InvalidMetadata('Business metadata is unsupported by this archive version')
    manifest = json.loads(archive.read('manifest.json'))
    check(isinstance(manifest, dict) and type(manifest.get('version')) is int and manifest['version'] == 1, 'Unsupported archive version')
    entries = manifest.get('objects')
    check(isinstance(entries, list) and len(entries) <= MAX_FILES and manifest.get('objectCount') == len(entries), 'Invalid object count')
    paths, keys = set(), set()
    for entry in entries:
        check(isinstance(entry, dict) and media_key(entry.get('key')), 'Invalid storage key')
        key, path, size, digest = (entry.get(field) for field in ('key', 'path', 'size', 'sha256'))
        check(isinstance(path, str) and path in names and path.startswith('objects/') and path not in paths and key not in keys,
              'Invalid or duplicate manifest mapping')
        check(type(size) is int and size == archive.getinfo(path).file_size and isinstance(digest, str)
              and re.fullmatch(r'[a-f0-9]{64}', digest), 'Invalid object size or checksum')
        mime, metadata = entry.get('contentType'), entry.get('s3Metadata')
        if not (isinstance(mime, str) and 0 < len(mime) <= 128 and mime.isascii() and mime.isprintable()
                and isinstance(metadata, dict) and safe_metadata(metadata) == metadata
                and sum(len(k) + len(v) for k, v in metadata.items()) <= 2048):
            raise InvalidMetadata('Invalid S3 metadata')
        paths.add(path)
        keys.add(key)
    total = sum(entry['size'] for entry in entries)
    check(total <= MAX_TOTAL and manifest.get('totalBytes') == total and paths == names - {'manifest.json', 'checksums.sha256'},
          'Unexpected ZIP entries or incorrect total size')
    check(archive.read('checksums.sha256') == checksum_index(entries), 'Checksum index disagrees with manifest')
    return entries, total


def validate_object(archive, entry, target=None):
    with archive.open(entry['path']) as source:
        verify_mime(entry['key'], entry['contentType'], source.peek(32)[:32])
        size, digest = stream_hash(source, target, entry['size'])
    check(size == entry['size'] and digest == entry['sha256'], 'Object checksum mismatch')
    if target is not None:
        target.seek(0)


def import_archive(store, source, preview, report, previous, record, continue_on_error=False):
    check_zip_index(source)
    with ZipFile(source) as archive:
        entries, total = inspect_archive(archive)
        progress = dict(total=len(entries), bytes=total, processed=0, new=0, existing=0, conflict=0, imported=0, failed=0, invalidMetadata=0)
        report(progress)
        # Validate every entry before any production write, including on resumed jobs.
        for entry in entries:
            validate_object(archive, entry)
        for entry in entries:
            key = entry['key']
            result = previous.get(key)
            if result is None:
                try:
                    result = store.compare(entry)
                    if result == 'new' and not preview:
                        with TemporaryFile() as payload:
                            validate_object(archive, entry, payload)
                            result = store.restore(entry, payload)
                except ObjectOperationError:
                    if not continue_on_error:
                        raise
                    result = 'failed'
                if not preview:
                    record(key, result)
            progress[result] += 1
            progress['processed'] += 1
            report(progress)
        return progress
