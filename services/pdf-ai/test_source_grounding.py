import copy
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from document_normalization import normalize_response
from image_grid import grid_hints, underlined_words
from source_text import check_coverage, read_source, split_rating_frames
from vision_document import extract_documents, document_to_tiptap, validate_response


def paragraph(text):
    return {'type':'paragraph','runs':[{'text':text}]}


def response(text, kind='NOTICE'):
    return {'documents':[{'continuation':False,'document':{'schemaVersion':1,'documentType':kind,'blocks':[paragraph(text)]}}]}


class SourceGroundingTest(unittest.TestCase):
    def test_measured_ruled_grid_preserves_borders_but_plain_tables_without_grid_stay_plain(self):
        value=response('Report')
        value['documents'][0]['document']['blocks'].append({'type':'table','variant':'plain','rows':[[{'runs':[{'text':'A'}]},{'runs':[{'text':'B'}]}]]})
        grid={'rows':1,'columns':2,'cells':[{'row':1,'column':c,'rowspan':1,'colspan':1} for c in (1,2)]}
        self.assertEqual(normalize_response(value,source_grids=[grid])['documents'][0]['document']['blocks'][1]['variant'],'bordered')
        self.assertEqual(normalize_response(value)['documents'][0]['document']['blocks'][1]['variant'],'plain')

    def test_bill_with_tax_and_card_payment_is_not_a_transport_ticket(self):
        for title,body,expected in [
            ('Bill to: Customer','Subtotal $70.00 Tax $5.00 Total due $75.00 billed to credit card','RECEIPT'),
            ('Bill to: Customer','Subtotal $70.00 Tax $5.00 Total due $75.00','INVOICE'),
            ('Boarding Pass','Bill to: Customer Subtotal $70.00 Tax $5.00','TICKET')]:
            value=response(title,'TICKET');value['documents'][0]['document']['blocks'].append(paragraph(body))
            self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],expected)

    def test_centered_caps_heading_can_be_only_slightly_larger_than_body(self):
        import pymupdf
        with pymupdf.open() as doc:
            pix=doc.new_page(width=600,height=300).get_pixmap()
        for x,expected in [(220,'DAILY DEPARTURES'),(20,'')]:
            def fake_ocr(image,language):
                with pymupdf.open() as doc:
                    page=doc.new_page(width=600,height=300)
                    page.insert_text((x,25),'DAILY DEPARTURES',fontsize=13)
                    page.insert_text((40,75),'From City Destination Fare Departure Time',fontsize=12)
                    page.insert_text((40,100),'Harbor Central Station Morning Service',fontsize=12)
                    return doc.tobytes()
            with patch.dict(os.environ,{'PDF_AI_OCR_HINTS':'true','TESSDATA_PREFIX':'mock'}),patch.object(pymupdf.Pixmap,'pdfocr_tobytes',fake_ocr):
                self.assertEqual(read_source(pix)['leading_heading'],expected)

    def test_explicit_form_and_information_headings_beat_layout_guesses(self):
        for title,body,raw,expected in [
            ('Visitor Satisfaction Survey','Name: Pat. Tell us how you feel.','TICKET','FORM'),
            ('WHILE YOU WERE OUT','Name: Pat Phone: 123','MESSAGE','FORM'),
            ('COURSE DESCRIPTION','Taught by: Pat','ARTICLE','OTHER'),
            ('Regional Weather Forecast','Today: cloudy','ARTICLE','OTHER'),
            ('Survey results improve','A news article about staff.','ARTICLE','ARTICLE')]:
            value=response(title,raw);value['documents'][0]['document']['blocks'].append(paragraph(body))
            self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],expected)
        value=response('Cooking instructions','MENU');value['documents'][0]['document']['blocks']+=[paragraph('Ingredients'),paragraph('Directions')]
        self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'OTHER')
        value['documents'][0]['document']['blocks'].append(paragraph('Soup $5'))
        self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'MENU')

    def test_rating_frame_panels_are_outside_the_actual_rating_matrix(self):
        cells=[]
        for r in range(1,7):
            if r in (1,2,6):cells.append({'row':r,'column':1,'rowspan':1,'colspan':2,'bounds':[0,(r-1)*10,20,r*10]})
            else:
                for c in (1,2):cells.append({'row':r,'column':c,'rowspan':1,'colspan':1,'bounds':[(c-1)*10,(r-1)*10,c*10,r*10]})
        grid={'rows':6,'columns':2,'cells':cells,'bounds':[0,0,20,60]}
        result=split_rating_frames([grid],'Guest satisfaction survey. Overall quality')[0]
        self.assertEqual(result['rows'],3)
        self.assertEqual(result['bounds'],[0,20,20,50])
        self.assertEqual(len(result['cells']),6)
        self.assertEqual(grid['rows'],6)
        self.assertEqual(split_rating_frames([grid],'Invoice total')[0],grid)

    def test_chat_cannot_pass_coverage_with_all_timestamps_omitted(self):
        source={'text':'Ari Hello [8:10 A.M.] Ben Agreed [8:12 A.M.]','titles':[]}
        with self.assertRaisesRegex(ValueError,'Chat timestamps'):
            check_coverage(response('Ari Hello Ben Agreed','MESSAGE'),source)

    def test_consecutive_printed_bullets_become_a_list_without_changing_text(self):
        value=response('Visitor rules')
        value['documents'][0]['document']['blocks']+=[paragraph('* Bring ID.'),paragraph('* Keep your ticket.')]
        result=normalize_response(value)['documents'][0]['document']['blocks']
        self.assertEqual(result[1]['type'],'bulletList')
        self.assertEqual(result[1]['items'][0][0]['runs'][0]['text'],'Bring ID.')
        self.assertEqual(normalize_response({'documents':[{'document':{'documentType':'NOTICE','blocks':result}}]})['documents'][0]['document']['blocks'],result)

    def test_news_media_in_advertisement_body_does_not_make_a_news_article(self):
        value=response('Communications vacancy','ADVERTISEMENT')
        value['documents'][0]['document']['blocks'].append(paragraph('Work with the news media and prepare newsletters.'))
        self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'ADVERTISEMENT')

    def test_email_contact_fields_are_not_document_titles(self):
        for title in ('E-mail:','E-mail: info@example.test'):
            value=response('Welcome to our hotel','NOTICE')
            self.assertEqual(normalize_response(value,source_titles=[title])['documents'][0]['document']['documentType'],'NOTICE')
        self.assertEqual(normalize_response(response('Hello','OTHER'),source_titles=['E-mail Message'])['documents'][0]['document']['documentType'],'EMAIL')

    def test_missing_source_gap_is_rejected_even_when_words_are_present(self):
        source={'text':'Please bring your form tomorrow.','titles':[],'gap_numbers':[135]}
        with self.assertRaisesRegex(ValueError,'numbered gaps'):
            check_coverage(response(source['text']),source)
        value=response(source['text']);value['documents'][0]['document']['blocks'][0]['runs'].append({'type':'blank','number':135})
        check_coverage(value,source)

    def test_chat_speakers_are_not_form_field_rows(self):
        text='Ari: Hello [8:10 A.M.] Ben: Agreed [8:12 A.M.]'
        source={'text':text,'titles':[],'source_fields':[['Ari:','Other'],['Ben:','Other'],['Ari:','Again'],['Ben:','Again']]}
        check_coverage(response(text,'MESSAGE'),source)
        with self.assertRaisesRegex(ValueError,'Form values'):
            check_coverage(response(text,'FORM'),source)

    def test_chat_mentioning_an_invoice_remains_a_message(self):
        value=response('Helen R: Did they send an invoice? [8:31 A.M.] Robin W: Yes. [8:34 A.M.]','MESSAGE')
        self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'MESSAGE')

    def test_insertion_points_do_not_override_the_type_of_a_notice_or_article(self):
        for kind in ('NOTICE','ARTICLE'):
            value=response('Community update [1] Bring recyclable items. [2] Collection starts Friday.',kind)
            self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],kind)

    def test_unknown_documents_use_clear_offer_or_visitor_information_context(self):
        for text,kind in [('Our package deals cost 550 per person.','ADVERTISEMENT'),('Museum Hours: 10 to 5. Visits are free; group bookings are required.','NOTICE')]:
            self.assertEqual(normalize_response(response(text,'OTHER'))['documents'][0]['document']['documentType'],kind)
        self.assertEqual(normalize_response(response('Hours: 10 to 5.','SCHEDULE'))['documents'][0]['document']['documentType'],'SCHEDULE')

    def test_travel_packages_with_flights_and_nights_are_not_a_restaurant_menu(self):
        value=response('Holiday package deals: flights and 7 nights half board, 550 per person.','MENU')
        self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'ADVERTISEMENT')
        self.assertEqual(normalize_response(response('Dinner package deals, 55 per person.','MENU'))['documents'][0]['document']['documentType'],'MENU')
        self.assertEqual(normalize_response(response('Wine flights and package deals on summer nights.','MENU'))['documents'][0]['document']['documentType'],'MENU')

    def test_upscaled_ocr_input_has_no_alpha_and_preserves_source_word_coordinates(self):
        import pymupdf
        with pymupdf.open() as doc:
            page=doc.new_page(width=300,height=200)
            pix=page.get_pixmap()
        def fake_ocr(image,language):
            self.assertFalse(image.alpha)
            self.assertEqual(image.width,750)
            with pymupdf.open() as doc:
                page=doc.new_page(width=750,height=500)
                page.insert_text((50,70),'Source heading and body')
                page.insert_text((50,100),'Invoice')
                page.insert_text((50,130),'Invoice #AB12')
                return doc.tobytes()
        with patch.dict(os.environ,{'PDF_AI_OCR_HINTS':'true','TESSDATA_PREFIX':'mock-ocr'}), patch.object(pymupdf.Pixmap,'pdfocr_tobytes',fake_ocr):
            source=read_source(pix)
        self.assertIn('Source heading and body',source['text'])
        self.assertEqual(source['titles'],['Invoice'])

    def test_visible_numbered_items_and_markers_are_normalized_without_changing_words(self):
        value=response('Heading')
        value['documents'][0]['document']['blocks'] += [paragraph('3. First item'),paragraph('4. Second item'),paragraph('Before [1] after _____ [131] _____ end.')]
        normalized=normalize_response(value)
        blocks=normalized['documents'][0]['document']['blocks']
        self.assertEqual(blocks[1]['type'],'orderedList')
        self.assertEqual(blocks[1]['start'],3)
        self.assertEqual(blocks[1]['items'][1][0]['runs'][0]['text'],'Second item')
        self.assertEqual([r.get('number') for r in blocks[2]['runs'] if 'number' in r],[1,131])
        self.assertEqual(value['documents'][0]['document']['blocks'][1]['runs'][0]['text'],'3. First item')
        self.assertEqual(normalize_response(normalized),normalized)

    def test_explicit_document_titles_and_chat_timestamps_beat_layout_guesses(self):
        for title,kind in [('Passenger Ticket','TICKET'),('Cafe Receipt','RECEIPT'),('Lunch Menu','MENU'),('MEMO','MEMO'),('Dear Ms. Rivera,','LETTER'),('Regional Business News','ARTICLE')]:
            with self.subTest(title=title):
                self.assertEqual(normalize_response(response(title,'SCHEDULE'))['documents'][0]['document']['documentType'],kind)
        text='Ari (8:10 A.M.) Hello. Ben (8:12 A.M.) Good morning.'
        self.assertEqual(normalize_response(response(text,'EMAIL'))['documents'][0]['document']['documentType'],'MESSAGE')

    def test_electronic_headers_are_not_reclassified_from_a_receipt_mentioned_in_body(self):
        value=response('From: Orders\nSubject: Receipt request\nPlease send the receipt.','NOTICE')
        self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'EMAIL')

    def test_invoice_title_beats_sender_and_recipient_address_fields(self):
        for title in ('Invoice','I n v o i c e'):
            value=response(title,'EMAIL')
            value['documents'][0]['document']['blocks'].append(paragraph('To: Customer From: Supplier Phone: 123'))
            self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'INVOICE')

    def test_email_address_field_does_not_turn_a_form_into_correspondence(self):
        value=response('Property Details','FORM')
        value['documents'][0]['document']['blocks'].append(paragraph('Name: Pat Email address: pat@example.com'))
        self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'FORM')

    def test_text_coverage_does_not_accept_an_empty_measured_table(self):
        value=response('Label price Value cost')
        value['documents'][0]['document']['blocks'].append({'type':'table','rows':[[{'runs':[]}]]})
        source={'text':'Label price Value cost','titles':[],'grids':[{'rows':2,'columns':2,'source_rows':[['Label','price'],['Value','cost']]}]}
        with self.assertRaisesRegex(ValueError,'source grid has 2 rows'):
            check_coverage(value,source)

    def test_complete_form_text_with_shifted_values_is_rejected(self):
        pairs=[['Name','Pat'],['City','Paris'],['Country','France'],['Phone','123']]
        source={'text':' '.join(text for pair in pairs for text in pair),'titles':[],'source_fields':pairs}
        cell=lambda text:{'runs':[{'text':text}]}
        value=response('Form')
        table={'type':'table','rows':[[cell(label),cell(data)] for label,data in pairs]}
        value['documents'][0]['document']['blocks'].append(table)
        check_coverage(value,source)
        table['rows']=[[cell(label),cell(pairs[(i+1)%len(pairs)][1])] for i,(label,_) in enumerate(pairs)]
        with self.assertRaisesRegex(ValueError,'shifted'):
            check_coverage(value,source)

    def test_existing_form_cells_are_realigned_only_when_every_source_pair_matches(self):
        pairs=[['Name','Pat'],['City','Paris'],['Country','France'],['Phone','123']]
        cell=lambda text:{'runs':[{'text':text}]}
        cells=[cell('Details')]+[cell(text) for pair in pairs for text in pair]+[cell('Required fields')]
        value=response('Form','FORM')
        value['documents'][0]['document']['blocks'].append({'type':'table','rows':[cells[i:i+2] for i in range(0,len(cells),2)]})
        result=normalize_response(value,source_fields=pairs)
        rows=result['documents'][0]['document']['blocks'][1]['rows']
        self.assertEqual([[c['runs'][0]['text'] for c in row] for row in rows[1:-1]],pairs)
        self.assertEqual(rows[0][0]['colspan'],2)
        self.assertEqual(rows[-1][0]['runs'][0]['text'],'Required fields')
        self.assertEqual(normalize_response(value,source_fields=[*pairs[:-1],['Phone','999']]),value)

    def test_existing_booking_footer_paragraphs_move_to_their_source_panels(self):
        cell=lambda text,footer=None:{'paragraphs':[paragraph(text)]+([paragraph(footer)] if footer else [])}
        value=response('Booking','TICKET')
        value['documents'][0]['document']['blocks'].append({'type':'table','rows':[[cell('A'),cell('B','First total 1h')],[cell('C'),cell('D','Second total 2h')]]})
        grid=lambda footer:{'rows':2,'columns':2,'footer_text':footer,'cells':[{'row':1,'column':c,'rowspan':1,'colspan':1} for c in (1,2)]+[{'row':2,'column':1,'rowspan':1,'colspan':2}]}
        result=normalize_response(value,source_grids=[grid('First total 1h'),grid('Second total 2h')])
        tables=result['documents'][0]['document']['blocks'][1:]
        self.assertEqual(len(tables),2)
        self.assertEqual([t['rows'][1][0]['paragraphs'][0]['runs'][0]['text'] for t in tables],['First total 1h','Second total 2h'])
        self.assertTrue(all(len(t['rows'][0][1]['paragraphs'])==1 for t in tables))
        document_to_tiptap(result['documents'][0]['document'])
        rows=value['documents'][0]['document']['blocks'][1]['rows']
        value['documents'][0]['document']['blocks'][1:]=[{'type':'table','rows':[row]} for row in rows]
        result=normalize_response(value,source_grids=[grid('First total 1h'),grid('Second total 2h')])
        tables=result['documents'][0]['document']['blocks'][1:]
        self.assertTrue(all(len(table['rows'])==2 and table['rows'][1][0]['colspan']==2 for table in tables))

    def test_measured_leading_heading_is_restored_only_for_one_document(self):
        value=response('Booking ID: A12','TICKET')
        result=normalize_response(value,source_heading='Booking Confirmation')
        self.assertEqual(result['documents'][0]['document']['blocks'][0]['runs'][0]['text'],'Booking Confirmation')
        self.assertEqual(result['documents'][0]['document']['documentType'],'TICKET')
        value['documents'].append(copy.deepcopy(value['documents'][0]))
        self.assertTrue(all(len(item['document']['blocks'])==1 for item in normalize_response(value,source_heading='Booking Confirmation')['documents']))

    def test_separate_faint_tables_do_not_gain_a_row_for_the_gap_between_them(self):
        import pymupdf
        with pymupdf.open() as doc:
            page=doc.new_page(width=600,height=500)
            for top in (20,260):
                color=(.75,.75,.75)
                page.draw_rect(pymupdf.Rect(20,top,580,top+180),color=color,width=1)
                page.draw_line((20,top+140),(580,top+140),color=color,width=1)
                page.draw_line((300,top),(300,top+140),color=color,width=1)
            grids=grid_hints(page.get_pixmap(matrix=pymupdf.Matrix(2,2)))
        self.assertEqual([(grid['rows'],grid['columns']) for grid in grids],[(2,2),(2,2)])

    def test_order_summary_without_proof_of_payment_is_a_form(self):
        value=response('Order Summary #12 Customer: Pat Item Size Quantity Price','RECEIPT')
        self.assertEqual(normalize_response(value)['documents'][0]['document']['documentType'],'FORM')

    def test_sequential_inline_part6_labels_require_image_reextraction_not_silent_conversion(self):
        value=response('Intro')
        value['documents'][0]['document']['blocks'].append({'type':'paragraph','runs':[{'text':'Before '},{'text':'131.'},{'text':' middle '},{'text':'132.'},{'text':' after.'}]})
        with self.assertRaisesRegex(ValueError,'Part 6 gap labels'):
            validate_response(value)
        normalized=normalize_response(value)
        self.assertEqual([r.get('number') for r in normalized['documents'][0]['document']['blocks'][1]['runs'] if r.get('type')=='blank'],[131,132])
        self.assertEqual(value['documents'][0]['document']['blocks'][1]['runs'][1]['text'],'131.')
        value['documents'][0]['document']['blocks'][1]['runs']=[{'text':'The numbered reference is 131.'}]
        validate_response(value)

    def test_source_full_width_footer_keeps_separate_model_lines_inside_one_cell(self):
        value=response('Invoice','INVOICE')
        cell=lambda text: {'runs':[{'text':text}]}
        value['documents'][0]['document']['blocks'].append({'type':'table','rows':[[cell('Item'),cell('Price')],[cell('Tax'),cell('$4'),cell('Shipping'),cell('$5')],[cell('Total'),cell('$59')]]})
        grid={'rows':2,'columns':2,'cells':[{'row':1,'column':c,'rowspan':1,'colspan':1} for c in (1,2)]+[{'row':2,'column':1,'rowspan':1,'colspan':2}]}
        result=normalize_response(value,source_grids=[grid])
        rows=result['documents'][0]['document']['blocks'][1]['rows']
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[1][0]['colspan'],2)
        self.assertEqual([''.join(r.get('text','') for r in p['runs']) for p in rows[1][0]['paragraphs']],['Tax $4','Shipping $5','Total $59'])

    def test_source_observed_header_lines_do_not_glue_together(self):
        value=response('')
        value['documents'][0]['document']['blocks'][0]['runs']=[{'text':'To: Team'},{'text':'From: Pat'},{'text':'Subject: Update'}]
        source_lines=['To: Team','From: Pat','Subject: Update']
        result=normalize_response(value,source_lines=source_lines)
        runs=result['documents'][0]['document']['blocks'][0]['runs']
        self.assertEqual([r.get('type') for r in runs].count('hardBreak'),2)
        self.assertEqual(normalize_response(result,source_lines=source_lines),result)
        plain=normalize_response(value)
        self.assertFalse(any(r.get('type')=='hardBreak' for r in plain['documents'][0]['document']['blocks'][0]['runs']))

    def test_source_header_inside_grid_cannot_be_replaced_by_column_labels(self):
        value=response('Order Summary Customer Pat')
        value['documents'][0]['document']['blocks'].append({'type':'table','rows':[[{'runs':[{'text':'Item Price'}]}]]})
        source={'text':'Order Summary Customer Pat Item Price','titles':[], 'grids':[{'header_text':'Order Summary Customer Pat'}]}
        with self.assertRaisesRegex(ValueError,'merged first table row'):
            check_coverage(value,source)
        value['documents'][0]['document']['blocks'][1]['rows'].insert(0,[{'runs':[{'text':'Order Summary Customer Pat'}]}])
        check_coverage(value,source)

    def test_adjacent_header_fields_get_spacing_only_from_source_word_boundaries(self):
        value=response('Cart','FORM')
        value['documents'][0]['document']['blocks'].append({'type':'table','rows':[[{'paragraphs':[{'type':'paragraph','runs':[{'text':'Order #3397'},{'text':'Customer: Pat'}]}]}],[{'runs':[{'text':'Blue'}]},{'runs':[{'text':'$4'}]}]]})
        grid={'rows':2,'columns':2,'header_text':'Order #3397 Customer: Pat','cells':[{'row':1,'column':1,'rowspan':1,'colspan':2}]+[{'row':2,'column':c,'rowspan':1,'colspan':1} for c in (1,2)]}
        result=normalize_response(value,source_grids=[grid])
        runs=result['documents'][0]['document']['blocks'][1]['rows'][0][0]['paragraphs'][0]['runs']
        self.assertEqual(''.join(r['text'] for r in runs),'Order #3397 Customer: Pat')
        self.assertEqual(value['documents'][0]['document']['blocks'][1]['rows'][0][0]['paragraphs'][0]['runs'][1]['text'],'Customer: Pat')

    def test_nested_browser_frame_does_not_hide_the_inner_grid(self):
        import pymupdf
        with pymupdf.open() as doc:
            page=doc.new_page(width=600,height=700)
            page.draw_rect(pymupdf.Rect(10,10,590,650),width=1)
            for y in (40,90):
                page.draw_line((10,y),(590,y),width=1)
            for y in (200,240,300,360,420):
                page.draw_line((80,y),(520,y),width=1)
            for x in (80,230,380,520):
                page.draw_line((x,200),(x,420),width=1)
            grids=grid_hints(page.get_pixmap(matrix=pymupdf.Matrix(2,2)))
        self.assertTrue(any(g['rows']==4 and g['columns']==3 for g in grids))

    def test_only_source_headings_with_matching_section_count_are_restored(self):
        value=response('Collect packages before noon.')
        result=normalize_response(value,source_titles=['NOTICE - Delivery Desk'])
        self.assertEqual(result['documents'][0]['document']['blocks'][0]['runs'][0]['text'],'NOTICE - Delivery Desk')
        result=normalize_response(value,source_titles=['NOTICE - First','EMAIL'])
        self.assertEqual(len(result['documents'][0]['document']['blocks']),1)

    def test_source_grid_merges_only_a_visibly_merged_full_row_and_keeps_all_text(self):
        value=response('Receipt','RECEIPT')
        table={'type':'table','rows':[[{'runs':[{'text':'Item'}]},{'runs':[{'text':'Price'}]}],[{'runs':[{'text':'TOTAL'}],'colspan':2},{'runs':[{'text':'$9.50'}],'colspan':2}]]}
        value['documents'][0]['document']['blocks'].append(table)
        grid={'rows':2,'columns':2,'cells':[{'row':1,'column':1,'rowspan':1,'colspan':1},{'row':1,'column':2,'rowspan':1,'colspan':1},{'row':2,'column':1,'rowspan':1,'colspan':2}]}
        result=normalize_response(value,source_grids=[grid])
        row=result['documents'][0]['document']['blocks'][1]['rows'][1]
        self.assertEqual(len(row),1)
        self.assertEqual(row[0]['colspan'],2)
        self.assertEqual([p['runs'][0]['text'] for p in row[0]['paragraphs']],['TOTAL','$9.50'])
        document_to_tiptap(result['documents'][0]['document'])

    def test_adjacent_row_tables_rejoin_only_when_single_source_grid_matches(self):
        value=response('Schedule','SCHEDULE')
        table=lambda text: {'type':'table','rows':[[{'runs':[{'text':text}]}]]}
        value['documents'][0]['document']['blocks'] += [table('First'),table('Second')]
        grid={'rows':2,'columns':1,'cells':[{'row':r,'column':1,'rowspan':1,'colspan':1} for r in (1,2)]}
        result=normalize_response(value,source_grids=[grid])
        self.assertEqual(len(result['documents'][0]['document']['blocks']),2)
        self.assertEqual(len(result['documents'][0]['document']['blocks'][1]['rows']),2)
        value['documents'][0]['document']['blocks'].insert(2,paragraph('Separate section'))
        self.assertEqual(len(normalize_response(value,source_grids=[grid])['documents'][0]['document']['blocks']),4)

    def test_incomplete_transcription_is_rejected_against_source_ocr(self):
        source={'text':'A source paragraph with many important details about dates prices locations and participants. '*5,'titles':[]}
        with self.assertRaisesRegex(ValueError,'coverage'):
            check_coverage(response('A source paragraph'),source)
        check_coverage(response(source['text']),source)

    def test_noisy_small_text_ocr_does_not_override_a_complete_transcription(self):
        source={'text':'Delivery Notice oner 2508 wil rive October 21 Pease Keep receipt 90 day assistance cal 555 0104', 'titles':[], 'hint_reliable':False}
        check_coverage(response('Delivery Notice Order G508 will arrive on October 21. Please keep the receipt for 30 days. For assistance, call 555-0184.'),source)
        with self.assertRaisesRegex(ValueError,'coverage'):
            check_coverage(response('Delivery Notice'),source)

    def test_ocr_bullet_glyphs_misread_as_orphan_letters_are_not_missing_prose(self):
        source={'text':'Volunteer Notice\ne\nBring gloves\ne\nWear comfortable shoes\ne\nMeet at the east gate', 'titles':[]}
        check_coverage(response('Volunteer Notice Bring gloves Wear comfortable shoes Meet at the east gate'),source)
        with self.assertRaisesRegex(ValueError,'coverage'):
            check_coverage(response('Volunteer Notice Bring gloves'),source)

    def test_underlines_apply_only_to_the_unique_source_phrase_and_preserve_marks(self):
        value=response('Start 7:00 A.M. End 8:30 A.M.')
        value['documents'][0]['document']['blocks'][0]['runs'][0]['marks']=['bold']
        result=normalize_response(value,source_underlines=['7:00 A.M.'])
        runs=result['documents'][0]['document']['blocks'][0]['runs']
        self.assertEqual([r['text'] for r in runs if 'underline' in r.get('marks',[])],['7:00 A.M.'])
        self.assertTrue(all('bold' in r['marks'] for r in runs))
        repeated=response('Open today. Open tomorrow.')
        self.assertEqual(normalize_response(repeated,source_underlines=['Open']),repeated)

    def test_pixel_underlines_group_words_and_exclude_long_table_rules(self):
        import pymupdf
        with pymupdf.open() as doc:
            page=doc.new_page(width=500,height=160)
            page.draw_line((30,52),(122,52),width=1)
            page.draw_line((20,102),(480,102),width=1)
            words=[(30,30,70,50,'7:00'),(75,30,120,50,'A.M.'),(30,80,75,100,'Item')]
            self.assertEqual(underlined_words(page.get_pixmap(),words),['7:00 A.M.'])

    def test_pixel_geometry_preserves_row_and_column_spans_but_does_not_split_passage_frames(self):
        import pymupdf
        with pymupdf.open() as doc:
            page=doc.new_page(width=600,height=420)
            for rect in [(35,90,525,126),(35,126,280,198),(280,126,525,162),(280,162,525,198)]:
                page.draw_rect(pymupdf.Rect(rect),width=.7)
            grids=grid_hints(page.get_pixmap(matrix=pymupdf.Matrix(2,2)))
            self.assertEqual(len(grids),1)
            self.assertEqual((grids[0]['rows'],grids[0]['columns']),(3,2))
            self.assertEqual([(c['rowspan'],c['colspan']) for c in grids[0]['cells']],[(1,2),(2,1),(1,1),(1,1)])
        with pymupdf.open() as doc:
            page=doc.new_page(width=600,height=600)
            for rect in [(25,25,575,200),(25,300,575,500)]:
                page.draw_rect(pymupdf.Rect(rect),width=.7)
            self.assertEqual(grid_hints(page.get_pixmap()),[])

    def test_truncated_output_gets_one_bounded_context_increase(self):
        import pymupdf
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ,{'PDF_AI_CONTEXT':'4096','PDF_AI_MAX_CONTEXT':'8192','PDF_AI_MAX_REPAIR_TOKENS':'5120','PDF_AI_REPAIR_ATTEMPTS':'0','PDF_AI_VISION_RETRIES':'0','PDF_AI_OCR_HINTS':'false'}):
            target=Path(tmp,'source.png')
            with pymupdf.open() as doc:
                doc.new_page(width=100,height=100).get_pixmap().save(str(target))
            contexts=[]
            limits=[]
            def post(base,route,payload,timeout):
                if route=='/api/show':
                    return {'capabilities':['vision']}
                contexts.append(payload['options']['num_ctx'])
                limits.append(payload['options']['num_predict'])
                if len(contexts)==1:
                    return {'done_reason':'length'}
                value=response('Complete source')
                value['documents'][0]['continuation']=True
                return {'done':True,'done_reason':'stop','message':{'content':json.dumps(value)}}
            with patch('vision_document.post_json',side_effect=post):
                value=extract_documents(target,source_url='/media/source.png')
            self.assertFalse(value['documents'][0]['continuation'])
            self.assertEqual(contexts,[4096,8192])
            self.assertEqual(limits,[3072,5120])
            os.environ['PDF_AI_CONTEXT']='8192'
            contexts.clear()
            limits.clear()
            with patch('vision_document.post_json',side_effect=post):
                extract_documents(target,source_url='/media/source.png')
            self.assertEqual(contexts,[8192,8192])
            self.assertEqual(limits,[3072,5120])


if __name__=='__main__':
    unittest.main()
