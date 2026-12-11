"""Check that the benchmark does not count text-only reconstructions as success."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('toeic_vision_smoke', ROOT / 'scripts/test-toeic-vision.py')
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


def document(blocks, kind='SCHEDULE'):
    return {'continuation':False, 'document': {'schemaVersion':1, 'documentType':kind, 'blocks':blocks}}


def paragraph(text):
    return {'type':'paragraph', 'runs':[{'text':text}]}


class VisionEvaluationTest(unittest.TestCase):
    def test_offer_prices_are_matched_to_their_section_despite_intro_mentions(self):
        sample={'type':'ADVERTISEMENT','texts':[],'sections':[{'heading':'Rome','texts':['\u20ac620 per person']},{'heading':'Riva','texts':['\u20ac550 per person']}]}
        value={'documents':[document([paragraph('Visit Rome this summer. Riva: \u20ac 550 per person. Rome: \u20ac 620 per person.')],'ADVERTISEMENT')]}
        self.assertTrue(smoke.checks(value,sample)['passed'])
        value['documents'][0]['document']['blocks'][0]=paragraph('Visit Rome this summer. Riva: \u20ac620 per person. Rome: \u20ac550 per person.')
        self.assertFalse(smoke.checks(value,sample)['passed'])

    def test_text_coverage_does_not_hide_lost_merged_cells(self):
        sample = {'type':'SCHEDULE', 'texts':['Day One'], 'spans':[{'text':'Day One', 'colspan':2}]}
        bad = {'documents':[document([{'type':'table', 'rows':[[{'runs':[{'text':'Day One'}]}]]}])]}
        self.assertFalse(smoke.checks(bad, sample)['passed'])
        bad['documents'][0]['document']['blocks'][0]['rows'][0][0]['colspan'] = 2
        self.assertTrue(smoke.checks(bad, sample)['passed'])

    def test_wrong_reading_order_and_document_count_fail(self):
        sample = {'type':'ARTICLE', 'texts':['Left first','Right last'], 'reading_order':['Left first','Right last']}
        value = {'documents':[document([paragraph('Right last'),paragraph('Left first')], 'ARTICLE')]}
        self.assertFalse(smoke.checks(value, sample)['passed'])
        value = {'documents':[document([paragraph('Left first'),paragraph('Right last')], 'ARTICLE')] * 2}
        self.assertFalse(smoke.checks(value, sample)['document_count'])

    def test_extra_underlining_does_not_pass_an_exact_underline_check(self):
        value = {'documents':[document([{'type':'paragraph', 'runs':[{'text':'08:00','marks':['underline']},{'text':'12:00','marks':['underline']}]}])]}
        result = smoke.checks(value, {'type':'SCHEDULE', 'texts':['08:00'], 'underline':'08:00'})
        self.assertFalse(result['underline_preserved'])

    def test_lines_must_remain_inside_the_same_cell(self):
        sample = {'type':'SCHEDULE', 'texts':['Line one','Line two'], 'same_cell':['Line one','Line two']}
        value = {'documents':[document([{'type':'table','rows':[[{'runs':[{'text':'Line one'}]},{'runs':[{'text':'Line two'}]}]]}])]}
        self.assertFalse(smoke.checks(value, sample)['multiline_same_cell'])

    def test_table_data_rows_require_prices_quantities_and_order_in_one_table(self):
        rows=[['Blue','1','$0.00'],['Gray','2','$50.00']]
        table={'type':'table','rows':[[{'runs':[{'text':text}]} for text in row] for row in rows]}
        value={'documents':[document([table],'FORM')]}
        sample={'type':'FORM','texts':[], 'table_data_rows':rows}
        self.assertTrue(smoke.checks(value,sample)['passed'])
        table['rows'][1][2]['runs'][0]['text']='$5.00'
        self.assertFalse(smoke.checks(value,sample)['passed'])

    def test_allowed_types_are_checked_for_each_document_in_order(self):
        sample={'texts':[], 'allowed_document_types':[['ADVERTISEMENT'],['FORM','OTHER']]}
        value={'documents':[document([paragraph('Ad')],'ADVERTISEMENT'),document([paragraph('Cart')],'FORM')]}
        self.assertTrue(smoke.checks(value,sample)['passed'])
        value['documents'].reverse()
        self.assertFalse(smoke.checks(value,sample)['passed'])

    def test_correct_blank_number_at_wrong_word_position_fails(self):
        value={'documents':[document([{'type':'paragraph','runs':[{'text':'We train '},{'type':'blank','number':131},{'text':' new staff.'}]}],'EMAIL')]}
        sample={'type':'EMAIL','texts':[],'blanks':[131], 'blank_contexts':[{'number':131,'before':'We train new','after':'staff.'}]}
        self.assertTrue(smoke.checks(value,sample)['blank_numbers_preserved'])
        self.assertFalse(smoke.checks(value,sample)['blank_positions_preserved'])

    def test_field_values_must_share_a_row_with_their_label(self):
        table={'type':'table','rows':[[{'runs':[{'text':'Country:'}]},{'runs':[{'text':'France'}]}]]}
        value={'documents':[document([table],'FORM')]}
        sample={'type':'FORM','texts':[],'field_pairs':[['Country','France']]}
        self.assertTrue(smoke.checks(value,sample)['passed'])
        table['rows']=[[{'runs':[{'text':'Country:'}]},{'runs':[{'text':'Phone:'}]}],[{'runs':[{'text':'France'}]},{'runs':[{'text':'123'}]}]]
        self.assertFalse(smoke.checks(value,sample)['passed'])

    def test_choice_labels_without_their_selected_state_do_not_pass(self):
        value={'documents':[document([paragraph('Room Type: Single Double')],'FORM')]}
        sample={'type':'FORM','texts':[],'selected_choices':[{'label':'Room Type','selected':['Double'],'unselected':['Single']}]}
        self.assertFalse(smoke.checks(value,sample)['passed'])
        value['documents'][0]['document']['blocks'][0]=paragraph('Room Type: [ ] Single [X] Double')
        self.assertTrue(smoke.checks(value,sample)['passed'])


if __name__ == '__main__':
    unittest.main()
