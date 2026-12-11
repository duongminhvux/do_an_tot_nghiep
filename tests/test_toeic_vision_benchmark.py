"""Dataset isolation and report accounting, independent of GPU inference."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('benchmark', Path(__file__).resolve().parents[1] / 'scripts/toeic_vision_benchmark.py')
benchmark = importlib.util.module_from_spec(spec)
spec.loader.exec_module(benchmark)


class BenchmarkTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        (self.folder/'image.png').write_bytes(b'image')
        (self.folder/'source.pdf').write_bytes(b'new-source')
        self.case = {'name':'case_one','path':'image.png','source_path':'source.pdf',
                     'source_sha256':benchmark.digest(self.folder/'source.pdf'),
                     'image_sha256':benchmark.digest(self.folder/'image.png'),
                     'split':'test','texts':['Number 42'],'annotation_status':'source_audited_checkpoints','tags':['table']}
        benchmark.write(self.folder/'excluded-sources.json', [])
        self.save([self.case])

    def save(self, cases):
        benchmark.write(self.folder/'cases.json', cases)

    def test_same_source_cannot_cross_splits_even_with_different_image_names(self):
        self.save([self.case, {**self.case,'name':'case_two','split':'train'}])
        with self.assertRaisesRegex(ValueError,'crosses splits'):
            benchmark.validate_cases(self.folder)

    def test_development_sources_are_rejected(self):
        benchmark.write(self.folder/'excluded-sources.json',[self.case['source_sha256']])
        with self.assertRaisesRegex(ValueError,'previously used'):
            benchmark.validate_cases(self.folder)

    def test_modified_image_and_modified_source_are_rejected(self):
        (self.folder/'image.png').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'Image changed'):
            benchmark.validate_cases(self.folder)
        (self.folder/'image.png').write_bytes(b'image')
        (self.folder/'source.pdf').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'Source changed'):
            benchmark.validate_cases(self.folder)

    def test_seal_rejects_label_changes_and_resealing(self):
        benchmark.seal(self.folder)
        benchmark.verify(self.folder)
        with self.assertRaisesRegex(ValueError,'already sealed'):
            benchmark.seal(self.folder)
        self.save([{**self.case,'texts':['easier answer']}])
        with self.assertRaisesRegex(ValueError,'labels or exclusions changed'):
            benchmark.verify(self.folder)

    def test_summary_counts_cases_not_number_of_errors_or_provider_calls(self):
        benchmark.seal(self.folder)
        run=self.folder/'run';run.mkdir()
        benchmark.write(run/'report.json', {'samples':[{
            'name':'case_one','schema_valid':True,'wall_seconds':12,
            'checks':{'passed':False,'missing_text':['Number 42'],'document_type':False,'table_data_rows':False,'warnings':[]},
            'inference':[{'scope':'page'},{'scope':'page'},{'scope':'focused-table'}]}]})
        summary=benchmark.summarize(self.folder,run)
        self.assertTrue(summary['complete'])
        self.assertEqual(summary['passed'],0)
        self.assertEqual(summary['failure_counts'],{'document_type':1,'table':1,'text_checkpoints':1,'numeric_checkpoints':1})
        self.assertEqual(summary['page_rereads'],1)
        self.assertEqual(summary['focused_rereads'],1)
        self.assertEqual(summary['successful_provider_calls'],3)

    def test_missing_cases_are_reported_as_incomplete(self):
        benchmark.seal(self.folder)
        run=self.folder/'run';run.mkdir()
        benchmark.write(run/'report.json',{'samples':[]})
        self.assertFalse(benchmark.summarize(self.folder,run)['complete'])

    def test_extraction_failure_does_not_count_unchecked_text_as_correct(self):
        degraded={**self.case,'name':'case_degraded','variant':'simulated_scan'}
        self.save([self.case,degraded])
        benchmark.seal(self.folder)
        run=self.folder/'run';run.mkdir()
        benchmark.write(run/'report.json',{'samples':[
            {'name':'case_one','schema_valid':True,'wall_seconds':1,
             'checks':{'passed':True,'missing_text':[],'warnings':[]},'inference':[]},
            {'name':'case_degraded','schema_valid':False,'wall_seconds':2,
             'error':'truncated output','inference':[]}]})
        summary=benchmark.summarize(self.folder,run)
        self.assertEqual(summary['text_checkpoint_counts'],{'assessed':1,'matched':1,'missing':0,'unassessed':1})
        self.assertEqual(summary['by_variant']['original'],{'total':1,'passed':1})
        self.assertEqual(summary['by_variant']['simulated_scan'],{'total':1,'passed':0})
        self.assertEqual(summary['failure_counts'],{'extraction_error':1})

    def test_classification_trace_distinguishes_normalization_error_from_model_error(self):
        run=self.folder/'run';run.mkdir()
        case={**self.case,'type':'NOTICE'}
        benchmark.write(run/'case_one.call-1.raw.json',{'done_reason':'stop','message':{
            'content':json.dumps({'documents':[{'document':{'documentType':'NOTICE'}}]})}})
        benchmark.write(run/'case_one.json',{'documents':[{'document':{'documentType':'EMAIL'}}]})
        trace=benchmark.classification_trace(run,case)
        self.assertTrue(trace['normalization_lost_correct_type'])
        self.assertFalse(trace['normalization_corrected_type'])
        benchmark.write(run/'case_one.json',{'documents':[{'document':{'documentType':'NOTICE'}}]})
        self.assertFalse(benchmark.classification_trace(run,case)['normalization_lost_correct_type'])


if __name__=='__main__':
    unittest.main()
