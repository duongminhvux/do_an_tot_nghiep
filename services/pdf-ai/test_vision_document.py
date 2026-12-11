import copy
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from vision_document import validate_response, document_to_tiptap, enrich_reading_documents, extract_documents, inference_schema, expand_compact_tables

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = json.loads((ROOT / 'tests/toeic-document.fixtures.json').read_text(encoding='utf8'))


def response(text='Source text', continuation=False):
    return {'documents': [{'continuation': continuation, 'document': {'schemaVersion': 1,
        'documentType': 'EMAIL', 'blocks': [{'type': 'paragraph', 'runs': [{'text': text}]}]}}]}


class VisionDocumentTest(unittest.TestCase):
    def test_compact_provider_cells_expand_to_shared_schema_with_spans_and_empty_lines(self):
        value=response()
        value['documents'][0]['document']['blocks']=[{'type':'table','variant':'bordered','rows':[[{'text':'Line one\nLine two','header':True,'rowspan':1,'colspan':2}],[{'text':'','header':False,'rowspan':1,'colspan':1},{'text':'X','header':False,'rowspan':1,'colspan':1}]]}]
        expanded=expand_compact_tables(value)
        validate_response(expanded)
        table=expanded['documents'][0]['document']['blocks'][0]
        self.assertEqual(table['rows'][0][0]['colspan'],2)
        self.assertEqual(len(table['rows'][0][0]['paragraphs']),2)
        self.assertEqual(table['rows'][1][0]['paragraphs'][0]['runs'][0]['text'],'')
        self.assertIn('text',value['documents'][0]['document']['blocks'][0]['rows'][0][0])
        rich=copy.deepcopy(value)
        rich['documents'][0]['document']['blocks'][0]['rows'][0][0]={'header':True,'rowspan':1,'colspan':2,'paragraphs':[{'type':'paragraph','runs':[{'text':'Bold then plain','marks':['bold']}]}]}
        self.assertEqual(expand_compact_tables(rich)['documents'][0]['document']['blocks'][0]['rows'][0][0]['paragraphs'][0]['runs'][0]['marks'],['bold'])
        value['documents'][0]['document']['blocks'][0]['rows'][0][0]['text']=None
        with self.assertRaisesRegex(ValueError,'Invalid compact'):
            expand_compact_tables(value)

    def test_missing_table_content_and_missing_meaningful_underline_need_review(self):
        value = response('Use the underlined hours.')
        with self.assertRaisesRegex(ValueError, 'underline'):
            validate_response(value)
        value = response()
        value['documents'][0]['document']['blocks'] = [{'type': 'table', 'rows': [[{'header': True}]]}]
        with self.assertRaises(ValueError):
            validate_response(value)

    def test_provider_schema_requires_cell_content_and_explicit_inline_marks(self):
        from jsonschema import Draft202012Validator
        schema = inference_schema()
        Draft202012Validator.check_schema(schema)
        value = response()
        value['documents'][0]['document']['blocks'][0]['runs'][0]['marks'] = []
        Draft202012Validator(schema).validate(value)
        del value['documents'][0]['document']['blocks'][0]['runs'][0]['marks']
        self.assertTrue(list(Draft202012Validator(schema).iter_errors(value)))

    def test_python_and_browser_conversion_match_for_all_fixtures(self):
        script = "import {documentToTiptap} from './packages/shared-types/src/toeic-document.mjs'; let s='';for await(const c of process.stdin)s+=c;process.stdout.write(JSON.stringify(JSON.parse(s).map(f=>documentToTiptap(f.document))));"
        js = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', script],
            cwd=ROOT, input=json.dumps(FIXTURES).encode('utf8')))
        for fixture, expected in zip(FIXTURES, js):
            with self.subTest(fixture=fixture['name']):
                validate_response({'documents': [{'continuation': False, 'document': fixture['document']}]})
                self.assertEqual(document_to_tiptap(fixture['document']), expected)

    def test_bad_json_schema_and_table_geometry_are_rejected(self):
        with self.assertRaises(ValueError):
            validate_response({'documents': [{'continuation': False, 'document': {'schemaVersion': 2}}]})
        bad = response()
        bad['documents'][0]['document']['blocks'] = [{'type': 'table', 'rows': [[{'runs': [], 'colspan': 2}], [{'runs': []}]]}]
        with self.assertRaisesRegex(ValueError, 'Uneven'):
            validate_response(bad)

    def make_result(self, count=1, part=7):
        passages = [{'id': f'p{i}', 'imageUrl': f'/media/source/p{i}.jpg', 'content': ''} for i in range(count)]
        return {'parts': [{'part': part, 'groups': [{'id': 'g', 'title': 'Questions 147–149', 'passages': passages}],
            'questions': [{'order':147, 'passageGroupTempId':'g', 'correctAnswer':'B', 'audioUrl':'/audio.mp3'}]}], 'warnings': []}

    def test_single_double_triple_and_continuation(self):
        for count in (1, 2, 3):
            with self.subTest(count=count), tempfile.TemporaryDirectory() as tmp:
                for i in range(count):
                    Path(tmp, f'p{i}.jpg').write_bytes(f'image{i}'.encode())
                original = self.make_result(count)
                calls = []
                def extract(path, **kwargs):
                    calls.append(path.name)
                    return response(path.name)
                value = enrich_reading_documents(original, [], tmp, '/media/source', extract=extract)
                passages = value['parts'][0]['groups'][0]['passages']
                self.assertEqual(len(passages), count)
                self.assertEqual([p['order'] for p in passages], list(range(1, count+1)))
                self.assertEqual(value['parts'][0]['questions'][0]['correctAnswer'], 'B')
                self.assertEqual(value['parts'][0]['questions'][0]['audioUrl'], '/audio.mp3')
                self.assertEqual(value['reviewStatus'], 'NEEDS_REVIEW')
                # Successful crops do not invoke inference again on a repeated job.
                enrich_reading_documents(self.make_result(count), [], tmp, '/media/source', extract=extract)
                self.assertEqual(len(calls), count)
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, 'p0.jpg').write_bytes(b'first')
            Path(tmp, 'p1.jpg').write_bytes(b'second')
            def extract(path, **kwargs):
                return response(path.name, continuation=path.name == 'p1.jpg')
            result = enrich_reading_documents(self.make_result(2), [], tmp, '/media/source', extract=extract)
            passages = result['parts'][0]['groups'][0]['passages']
            self.assertEqual(len(passages), 1)
            self.assertIn('p0.jpg', passages[0]['content'])
            self.assertIn('p1.jpg', passages[0]['content'])

    def test_failure_keeps_source_and_retries_only_failed_crops(self):
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, 'p0.jpg').write_bytes(b'first')
            Path(tmp, 'p1.jpg').write_bytes(b'second')
            calls = []
            def extract(path, **kwargs):
                calls.append(path.name)
                if path.name == 'p1.jpg':
                    raise ValueError('out of VRAM')
                return response()
            result = enrich_reading_documents(self.make_result(2), [], tmp, '/media/source', extract=extract)
            self.assertTrue(result['needsReview'])
            self.assertIn('imageUrl', result['parts'][0]['groups'][0]['passages'][0])
            enrich_reading_documents(self.make_result(2), [], tmp, '/media/source', extract=extract)
            self.assertEqual(calls, ['p0.jpg', 'p1.jpg', 'p1.jpg'])

    def test_part6_rejects_lost_or_changed_blank_numbers(self):
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, 'p0.jpg').write_bytes(b'first')
            result = self.make_result(part=6)
            value = enrich_reading_documents(result, [], tmp, '/media/source', extract=lambda *a, **k: response())
            self.assertTrue(value['needsReview'])
            self.assertIn('imageUrl', value['parts'][0]['groups'][0]['passages'][0])

    def image(self, tmp):
        import pymupdf
        path = Path(tmp, 'source.jpg')
        doc = pymupdf.open()
        page = doc.new_page(width=100, height=100)
        page.insert_text((10,20), 'Source')
        page.get_pixmap().save(str(path))
        doc.close()
        return path

    def test_runtime_capabilities_timeout_truncation_bad_json_and_cancellation(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {'PDF_AI_VISION_RETRIES':'0', 'PDF_AI_REPAIR_ATTEMPTS':'0', 'PDF_AI_MAX_CONTEXT':'4096', 'PDF_AI_CONTEXT':'4096', 'PDF_AI_OCR_HINTS':'false'}):
            path = self.image(tmp)
            with patch('vision_document.post_json', return_value={'capabilities':['completion']}) as post:
                with self.assertRaisesRegex(ValueError, 'Vision'):
                    extract_documents(path, source_url='/media/source.jpg')
                self.assertEqual(post.call_count, 1)
            for error in (TimeoutError('timeout'), ValueError('out of VRAM')):
                with patch('vision_document.post_json', side_effect=[{'capabilities':['vision']}, error]):
                    with self.assertRaises(ValueError):
                        extract_documents(path, source_url='/media/source.jpg')
            for bad in ({'done_reason':'length'}, {'message':{'content':'{broken'}}):
                with patch('vision_document.post_json', side_effect=[{'capabilities':['vision']}, bad]):
                    with self.assertRaises(ValueError):
                        extract_documents(path, source_url='/media/source.jpg')
            with patch('vision_document.post_json') as post:
                with self.assertRaises(InterruptedError):
                    extract_documents(path, source_url='/media/source.jpg', cancel=lambda: True)
                post.assert_not_called()

    def test_sampling_controls_are_configurable_and_keep_deterministic_decoding(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {'PDF_AI_REPEAT_PENALTY': '1.2', 'PDF_AI_REPEAT_LAST_N': '192'}):
            path = self.image(tmp)
            raw = {'done': True, 'done_reason': 'stop', 'message': {'content': json.dumps(response())}}
            with patch('vision_document.post_json', side_effect=[{'capabilities': ['vision']}, raw]) as post:
                extract_documents(path, source_url='/media/source.jpg')
            options = post.call_args_list[1].args[2]['options']
            self.assertEqual(options['temperature'], 0)
            self.assertEqual(options['repeat_penalty'], 1.2)
            self.assertEqual(options['repeat_last_n'], 192)


if __name__ == '__main__':
    unittest.main()
