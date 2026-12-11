import copy
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import pymupdf

from focused_recovery import recover_table, reread_units, recover_choices, recover_offers, recover_gaps, recover_chat
from vision_document import extract_documents


class FocusedRecoveryTest(unittest.TestCase):
    def test_table_recovery_keeps_adjacent_correspondence_separate(self):
        value=self.table_value();value['documents'][0]['document']['blocks'][0]['runs'][0]['text']='Keep Label Service'
        other={'document':{'documentType':'EMAIL','blocks':[{'type':'paragraph','runs':[{'text':'From: Pat. Separate message.'}]}]}}
        value['documents'].append(other);original=copy.deepcopy(other)
        self.assertTrue(recover_table(value,self.table_source(),self.pix,self.post({'rows':[['Label','Rating'],['Service','X']],'headerRows':[0]}),'local',self.payload))
        self.assertEqual(value['documents'][1],original)
        self.assertEqual(len(value['documents'][0]['document']['blocks'][1]['rows']),2)

    def test_printed_question_number_and_unresolved_dash_trigger_gap_reread(self):
        for kind,text,expected_calls in [('ARTICLE','Sales —— fall.',2),('INVOICE','Invoice 144. Reference —— due.',1)]:
            source={'text':'Market Update Sales 144. fall.' if kind=='ARTICLE' else text,'titles':[],'word_count':6,'hint_reliable':True,'grids':[],'gap_candidates':[144],'gap_numbers':[]}
            raw={'documents':[{'continuation':False,'document':{'schemaVersion':1,'documentType':kind,'blocks':[{'type':'paragraph','runs':[{'text':text,'marks':[]}]}]}}]}
            calls=[]
            def post(base,route,payload,timeout):
                if route=='/api/show':return {'capabilities':['vision']}
                calls.append(payload)
                data={'title':'Market Update','paragraphs':[['Sales ',144,' fall.']],'warnings':[]} if 'paragraphs' in payload['format']['properties'] else raw
                return {'done':True,'done_reason':'stop','message':{'content':json.dumps(data)}}
            with tempfile.TemporaryDirectory() as tmp:
                path=Path(tmp,'page.png');self.pix.save(str(path))
                with patch('source_text.read_source',return_value=source),patch('vision_document.post_json',side_effect=post):
                    value=extract_documents(path,source_url='/media/page.png')
            self.assertEqual(len(calls),expected_calls)
            if kind=='ARTICLE':self.assertEqual(value['documents'][0]['document']['blocks'][1]['runs'][1],{'type':'blank','number':144})

    def test_gap_fragments_restore_only_word_boundaries_observed_in_source(self):
        value={'documents':[{'document':{'blocks':[]}}]}
        data={'title':'','paragraphs':[['We write','speeches for the com','pany.',135]],'warnings':[]}
        recover_gaps(value,{'gap_numbers':[135],'text':'We write\nspeeches for the company.'},self.pix,self.post(data),'local',self.payload)
        runs=value['documents'][0]['document']['blocks'][0]['runs']
        self.assertEqual(''.join(run.get('text','') for run in runs),'We write speeches for the company.')

    def test_chat_reread_keeps_timestamp_with_each_speaker_and_rejects_missing_time(self):
        value={'documents':[{'document':{'documentType':'MESSAGE','blocks':[]}}]}
        data={'messages':[{'speaker':'Ari','text':'Hello','timestamp':'8:10 A.M.'},{'speaker':'Ben','text':'Agreed','timestamp':'8:12 A.M.'}],'warnings':[]}
        recover_chat(value,{},self.pix,self.post(data),'local',self.payload)
        blocks=value['documents'][0]['document']['blocks']
        self.assertEqual(blocks[0]['runs'][1]['text'],'Hello [8:10 A.M.]')
        self.assertEqual(blocks[1]['runs'][0]['text'],'Ben: ')
        original=copy.deepcopy(value);data['messages'][1]['timestamp']=''
        with self.assertRaisesRegex(ValueError,'omitted a timestamp'):
            recover_chat(value,{},self.pix,self.post(data),'local',self.payload)
        self.assertEqual(value,original)

    def test_recovered_table_deduplicates_only_prose_not_observed_outside_the_grid(self):
        for outside,remaining in [('',1),('Keep this body',2)]:
            source=self.table_source();source['grids'][0]['outside_text']=outside
            value=self.table_value()
            recover_table(value,source,self.pix,self.post({'rows':[['Keep this body','Rating'],['Service','X']],'headerRows':[0]}),'local',self.payload)
            self.assertEqual(len(value['documents'][0]['document']['blocks']),remaining)

    def test_one_dense_measured_grid_replaces_several_incorrect_model_tables(self):
        source={'grids':[{'rows':6,'columns':6,'bounds':[0,0,120,100],'source_rows':[['']*6 for _ in range(6)],'cells':[{'row':r,'column':c,'rowspan':1,'colspan':1} for r in range(1,7) for c in range(1,7)]}]}
        value=self.table_value();value['documents'][0]['document']['blocks'].append(copy.deepcopy(value['documents'][0]['document']['blocks'][1]))
        self.assertTrue(recover_table(value,source,self.pix,self.post({'rows':[['']*6 for _ in range(6)],'headerRows':[]}),'local',self.payload))
        blocks=value['documents'][0]['document']['blocks']
        self.assertEqual(sum(block['type']=='table' for block in blocks),1)
        self.assertEqual(blocks[0]['runs'][0]['text'],'Keep this body')

    def test_focused_gaps_preserve_positions_and_do_not_fill_answers(self):
        value={'documents':[{'document':{'blocks':[]}}]}
        data={'title':'Staff update','paragraphs':[['Please ',135,' your forms.'],['136.']],'warnings':[]}
        self.assertTrue(recover_gaps(value,{'gap_numbers':[135]},self.pix,self.post(data),'local',self.payload))
        runs=value['documents'][0]['document']['blocks'][1]['runs']
        self.assertEqual(runs,[{'text':'Please ','marks':[]},{'type':'blank','number':135},{'text':' your forms.','marks':[]}])
        self.assertEqual(value['documents'][0]['document']['blocks'][2]['runs'],[{'type':'blank','number':136}])

    def test_focused_matrix_keeps_measured_merged_cells_and_rejects_covered_text(self):
        source=self.table_source();source['grids'][0]['cells']=[{'row':1,'column':1,'rowspan':1,'colspan':2},{'row':2,'column':1,'rowspan':1,'colspan':1},{'row':2,'column':2,'rowspan':1,'colspan':1}]
        value=self.table_value()
        recover_table(value,source,self.pix,self.post({'rows':{'r1':['Title'],'r2':['Service','X']},'headerRows':[0]}),'local',self.payload)
        self.assertEqual(value['documents'][0]['document']['blocks'][1]['rows'][0][0]['colspan'],2)
        with self.assertRaisesRegex(ValueError,'invalid physical rows'):
            recover_table(value,source,self.pix,self.post({'rows':{'r1':['Title','Lost text'],'r2':['Service','X']},'headerRows':[0]}),'local',self.payload)

    def test_incomplete_or_duplicate_gap_reread_does_not_replace_body(self):
        for paragraphs in [[['Missing ',136]],[[135,' duplicated ',135]]]:
            value={'documents':[{'document':{'blocks':[{'type':'paragraph','runs':[{'text':'Keep body'}]}]}}]}
            original=copy.deepcopy(value)
            with self.assertRaisesRegex(ValueError,'omitted or duplicated'):
                recover_gaps(value,{'gap_numbers':[135]},self.pix,self.post({'title':'','paragraphs':paragraphs,'warnings':[]}),'local',self.payload)
            self.assertEqual(value,original)

    def setUp(self):
        with pymupdf.open() as doc:
            self.pix=doc.new_page(width=120,height=100).get_pixmap()
        self.payload={'model':'test','stream':False,'options':{'num_ctx':8192,'num_predict':3072}}

    def post(self,data):
        def call(base,route,payload):
            self.assertEqual(route,'/api/chat')
            self.assertEqual(payload['options']['num_ctx'],4096)
            self.assertEqual(len(payload['messages'][1]['images']),1)
            return {'done':True,'done_reason':'stop','message':{'content':json.dumps(data)}}
        return call

    def table_value(self):
        return {'documents':[{'document':{'blocks':[{'type':'paragraph','runs':[{'text':'Keep this body'}]},{'type':'table','rows':[[{'runs':[]}]]}]}}]}

    def table_source(self):
        return {'grids':[{'rows':2,'columns':2,'bounds':[5,5,115,95],'source_rows':[['Label','Rating'],['Service','X']],'cells':[{'row':r,'column':c,'rowspan':1,'colspan':1} for r in (1,2) for c in (1,2)]}]}

    def test_repair_replaces_only_the_measured_table_with_actual_reread_content(self):
        value=self.table_value()
        changed=recover_table(value,self.table_source(),self.pix,self.post({'rows':[['Label','Rating'],['Service','X']],'headerRows':[0]}),'local',self.payload)
        self.assertTrue(changed)
        blocks=value['documents'][0]['document']['blocks']
        self.assertEqual(blocks[0]['runs'][0]['text'],'Keep this body')
        self.assertEqual(blocks[1]['rows'][1][1]['paragraphs'][0]['runs'][0]['text'],'X')
        self.assertTrue(blocks[1]['rows'][0][0]['header'])

    def test_invalid_or_ragged_reread_never_replaces_the_draft(self):
        value=self.table_value();original=copy.deepcopy(value)
        with self.assertRaisesRegex(ValueError,'dimensions'):
            recover_table(value,self.table_source(),self.pix,self.post({'rows':[['X']],'headerRows':[]}),'local',self.payload)
        self.assertEqual(value,original)

    def test_cancellation_is_checked_before_any_recovery_request(self):
        def fail(*args):self.fail('Network called after cancellation')
        with self.assertRaises(InterruptedError):
            recover_table(self.table_value(),self.table_source(),self.pix,fail,'local',self.payload,cancel=lambda:True)

    def test_units_change_only_after_a_unique_confident_source_reread(self):
        source={'ambiguous_units':[{'token':'ITB','bounds':[0,20,120,50]}]}
        for text,uncertain,expected in [('Disk (1TB* 150)',False,'Disk (1TB* 150)'),('Disk (1TB* 150)',True,'Disk (ITB* 150)'),('Disk (IGB* 150)',False,'Disk (ITB* 150)')]:
            with self.subTest(text=text,uncertain=uncertain):
                value={'text':'Disk (ITB* 150)'}
                reread_units(value,source,self.pix,self.post({'text':text,'uncertain':uncertain}),'local',self.payload)
                self.assertEqual(value['text'],expected)

    def test_choice_reread_restores_spacing_and_states_without_changing_option_words(self):
        value={'documents':[{'document':{'blocks':[{'type':'paragraph','runs':[{'text':'Room Type: SingleDouble'}]}]}}]}
        data={'label':'Room Type:','options':[{'text':'Single','selected':False},{'text':'Double','selected':True}]}
        recover_choices(value,{'choice_regions':[[0,20,120,50]]},self.pix,self.post(data),'local',self.payload)
        self.assertEqual(value['documents'][0]['document']['blocks'][0]['runs'][0]['text'],'Room Type: [ ] Single [X] Double')
        original=copy.deepcopy(value)
        data['options'][1]['text']='Invented option'
        recover_choices(value,{'choice_regions':[[0,20,120,50]]},self.pix,self.post(data),'local',self.payload)
        self.assertEqual(value,original)

    def test_multiple_candidate_occurrences_are_left_for_review(self):
        value={'text':'ITB and ITB'}
        def fail(*args):self.fail('Ambiguous repeated unit should not be reread')
        # A single run can contain multiple occurrences; prevent a blind first-match edit.
        source={'ambiguous_units':[{'token':'ITB','bounds':[0,20,120,50]},{'token':'ITB','bounds':[0,60,120,90]}]}
        reread_units(value,source,self.pix,fail,'local',self.payload)
        self.assertEqual(value['text'],'ITB and ITB')
        source['ambiguous_units']=source['ambiguous_units'][:1]
        reread_units(value,source,self.pix,fail,'local',self.payload)
        self.assertEqual(value['text'],'ITB and ITB')

    def test_uncertain_glyphs_retain_original_text_and_raise_a_review_warning(self):
        value={'documents':[{'document':{'blocks':[{'type':'paragraph','runs':[{'text':'Disk ITB'}]}]}}]}
        source={'ambiguous_units':[{'token':'ITB','bounds':[0,20,120,50]}]}
        reread_units(value,source,self.pix,self.post({'text':'Disk 1TB','uncertain':True}),'local',self.payload)
        doc=value['documents'][0]['document']
        self.assertEqual(doc['blocks'][0]['runs'][0]['text'],'Disk ITB')
        self.assertIn('source review required',doc['warnings'][0])

    def test_import_recovers_one_missing_table_and_preserves_surrounding_prose(self):
        source=self.table_source()
        source.update(text='The retained body content',titles=[],word_count=4,hint_reliable=True)
        raw={'documents':[{'continuation':False,'document':{'schemaVersion':1,'documentType':'FORM','blocks':[{'type':'paragraph','runs':[{'text':'The retained body content'}]},{'type':'table','rows':[[{'runs':[]}]]}]}}]}
        chats=[]
        def post(base,route,payload,timeout):
            if route=='/api/show':return {'capabilities':['vision']}
            chats.append(payload)
            content=raw if len(chats)==1 else {'rows':[['Label','Rating'],['Service','X']],'headerRows':[0]}
            return {'done':True,'done_reason':'stop','message':{'content':json.dumps(content)}}
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{'PDF_AI_REPAIR_ATTEMPTS':'0','PDF_AI_VISION_RETRIES':'0'}):
            target=Path(tmp,'source.png');self.pix.save(str(target))
            with patch('source_text.read_source',return_value=source),patch('vision_document.post_json',side_effect=post):
                value=extract_documents(target,source_url='/media/source.png')
        self.assertEqual(len(chats),2)
        blocks=value['documents'][0]['document']['blocks']
        self.assertEqual(blocks[0]['runs'][0]['text'],'The retained body content')
        self.assertEqual(len(blocks[1]['rows']),2)

    def test_failed_focused_repair_is_not_repeated_by_the_page_retry(self):
        source=self.table_source();source.update(text='The retained body content',titles=[],word_count=4,hint_reliable=True)
        raw={'documents':[{'continuation':False,'document':{'schemaVersion':1,'documentType':'FORM','blocks':[{'type':'paragraph','runs':[{'text':'The retained body content'}]},{'type':'table','rows':[[{'runs':[]}]]}]}}]}
        scopes=[]
        def post(base,route,payload,timeout):
            if route=='/api/show':return {'capabilities':['vision']}
            focused='rows' in payload['format']['properties']
            scopes.append('table' if focused else 'page')
            content={'rows':[['invalid']],'headerRows':[]} if focused else raw
            return {'done':True,'done_reason':'stop','message':{'content':json.dumps(content)}}
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{'PDF_AI_REPAIR_ATTEMPTS':'1','PDF_AI_VISION_RETRIES':'0'}):
            target=Path(tmp,'source.png');self.pix.save(str(target))
            with patch('source_text.read_source',return_value=source),patch('vision_document.post_json',side_effect=post),patch('vision_document.time.sleep'):
                with self.assertRaises(ValueError):extract_documents(target,source_url='/media/source.png')
        self.assertEqual(scopes,['page','table','page'])

    def test_import_recovers_advertisement_cards_as_offer_blocks_not_table_cells(self):
        source={'text':'Summer packages Alpha Beta price','titles':[],'word_count':5,'offer_cards':True,'grids':[]}
        cell=lambda text:{'runs':[{'text':text}]}
        raw={'documents':[{'continuation':False,'document':{'schemaVersion':1,'documentType':'ADVERTISEMENT','blocks':[{'type':'table','rows':[[cell('A')],[cell('B'),cell('C')]]}]}}]}
        compact={'title':'Summer packages','intro':['Select your price'],'offers':[{'heading':'Alpha','price':'100','items':['Breakfast']},{'heading':'Beta','price':'200','items':['Dinner']}],'notes':['Terms apply'],'warnings':[]}
        scopes=[]
        def post(base,route,payload,timeout):
            if route=='/api/show':return {'capabilities':['vision']}
            focused='offers' in payload['format']['properties'];scopes.append('offers' if focused else 'page')
            return {'done':True,'done_reason':'stop','message':{'content':json.dumps(compact if focused else raw)}}
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{'PDF_AI_REPAIR_ATTEMPTS':'0','PDF_AI_VISION_RETRIES':'0'}):
            target=Path(tmp,'source.png');self.pix.save(str(target))
            with patch('source_text.read_source',return_value=source),patch('vision_document.post_json',side_effect=post):
                value=extract_documents(target,source_url='/media/source.png')
        self.assertEqual(scopes,['page','offers'])
        blocks=value['documents'][0]['document']['blocks']
        self.assertFalse(any(block['type']=='table' for block in blocks))
        self.assertEqual([block['runs'][0]['text'] for block in blocks if block['type']=='heading'],['Summer packages','Alpha','Beta'])
        self.assertEqual(sum(block['type']=='bulletList' for block in blocks),2)

    def test_incomplete_offer_reread_never_replaces_the_draft(self):
        value=self.table_value();value['documents'][0]['document']['documentType']='ADVERTISEMENT'
        original=copy.deepcopy(value)
        with self.assertRaisesRegex(ValueError,'advertisement'):
            recover_offers(value,{'offer_cards':True},self.pix,self.post({'title':'Title','intro':[],'offers':[],'notes':[],'warnings':[]}),'local',self.payload)
        self.assertEqual(value,original)
