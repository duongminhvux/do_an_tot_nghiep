"""Run real local Vision inference on deterministic TOEIC-style fixtures.

No exam/database writes and no model downloads. Artifacts include source PNGs,
raw extracted documents, Tiptap JSON, timings and explicit content checks.
"""
import argparse
import base64
import copy
import json
import logging
import os
import re
from pathlib import Path
import subprocess
import sys
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services/pdf-ai'))


def generate_samples(folder):
    import pymupdf
    samples = []

    def page(name, heading):
        doc = pymupdf.open()
        p = doc.new_page(width=600, height=660)
        p.insert_text((40, 52), heading, fontsize=20, fontname='hebo')
        return doc, p

    def text(p, x, y, value, bold=False, underline=False):
        font = 'hebo' if bold else 'helv'
        p.insert_text((x, y), value, fontsize=12, fontname=font)
        if underline:
            width = pymupdf.get_text_length(value, fontname=font, fontsize=12)
            p.draw_line((x, y + 2), (x + width, y + 2), width=.8)

    def table(p, rows, y=120, underline=None):
        left, widths, row_height = 40, [250, 250], 40
        for r, values in enumerate(rows):
            for c, value in enumerate(values):
                x = left + sum(widths[:c])
                p.draw_rect(pymupdf.Rect(x, y + r * row_height, x + widths[c], y + (r + 1) * row_height), width=.6)
                text(p, x + 10, y + r * row_height + 25, value, bold=r == 0, underline=(r, c) == underline)

    def save(name, doc, p, expected):
        path = folder / f'{name}.png'
        p.get_pixmap(matrix=pymupdf.Matrix(2, 2)).save(str(path))
        doc.save(str(folder / f'{name}.pdf'))
        doc.close()
        samples.append({'name': name, 'path': path, **expected})

    doc, p = page('schedule', 'Meeting Schedule')
    text(p, 40, 90, 'Please arrange meetings during the underlined hours.')
    rows = [['Winnipeg', 'Toulouse'], ['7:00 A.M.', '2:00 P.M.'], ['8:30 A.M.', '3:30 P.M.']]
    table(p, rows, underline=(1, 0))
    save('schedule', doc, p, {'type': 'SCHEDULE', 'texts': ['Meeting Schedule', 'Please arrange meetings during the underlined hours.'], 'table': rows, 'underline': '7:00 A.M.'})

    doc, p = page('invoice', 'Invoice #AB-209')
    text(p, 40, 90, 'Customer: Mina Park')
    rows = [['Item', 'Price'], ['Paper', '$12.50'], ['Pens', '$7.50']]
    table(p, rows)
    text(p, 40, 285, 'Total: $20.00', bold=True)
    save('invoice', doc, p, {'type': 'INVOICE', 'texts': ['Invoice #AB-209', 'Customer: Mina Park', 'Total: $20.00'], 'table': rows})

    doc, p = page('email', 'Office Relocation')
    for i, line in enumerate(['From: Mina Park', 'To: All staff', 'Date: December 5, 2026', 'Subject: Office relocation']):
        text(p, 40, 95 + i * 25, line)
    for i, line in enumerate(['Dear colleagues,', 'Our office will move to 18 Lake Street on December 12.', 'Please label all boxes before Friday.', 'Thank you,', 'Mina']):
        text(p, 40, 225 + i * 28, line)
    save('email', doc, p, {'type': 'EMAIL', 'texts': ['Mina Park', 'All staff', 'December 5, 2026', 'Office relocation', 'Dear colleagues,', 'Our office will move to 18 Lake Street on December 12.', 'Please label all boxes before Friday.', 'Thank you,', 'Mina']})

    doc, p = page('part6', 'Staff Notice')
    for i, line in enumerate(['The staff meeting will be held _____ [131] _____ Monday.', 'Please bring your _____ [132] _____ to the meeting.', 'The director will _____ [133] _____ the new schedule.', '_____ [134] _____', 'Thank you for your cooperation.']):
        text(p, 40, 110 + i * 35, line)
    save('part6', doc, p, {'type': 'NOTICE', 'texts': ['Staff Notice', 'Thank you for your cooperation.'], 'blanks': [131, 132, 133, 134]})
    return samples


def checks(value, sample):
    def nodes(item):
        if isinstance(item, dict):
            yield item
            for child in item.values():
                yield from nodes(child)
        elif isinstance(item, list):
            for child in item:
                yield from nodes(child)
    documents = [item['document'] for item in value['documents']]
    all_nodes = list(nodes(documents))
    normalize = lambda s: ' '.join(s.split())
    plain = normalize(' '.join(n.get('text', '') for n in all_nodes))
    expected_types = sample.get('allowed_document_types') or sample.get('types', [sample.get('type')])
    result = {'document_count': len(documents) == len(expected_types)}
    if sample.get('allowed_document_types'):
        result['document_type'] = len(documents) == len(expected_types) and all(doc['documentType'] in allowed for doc, allowed in zip(documents, expected_types))
    elif sample.get('allowed_types'):
        result['document_type'] = len(documents) == 1 and documents[0]['documentType'] in sample['allowed_types']
    else:
        result['document_type'] = [doc['documentType'] for doc in documents] == expected_types
    result['missing_text'] = [text for text in sample['texts'] if normalize(text) not in plain]
    if 'sections' in sample:
        def section_text(text):
            return re.sub(r'([$\u20ac\u00a3])\s+',r'\1',normalize(text))
        source=section_text(plain)
        positions={item['heading']:[match.start() for match in re.finditer(r'(?<!\w)'+re.escape(section_text(item['heading']))+r'(?!\w)',source)] for item in sample['sections']}
        matched=True
        for item in sample['sections']:
            valid=False
            for start in positions[item['heading']]:
                end=min((pos for heading,values in positions.items() if heading!=item['heading'] for pos in values if pos>start),default=len(source))
                if all(section_text(text) in source[start:end] for text in item['texts']):valid=True
            if not valid:matched=False
        result['section_content_association']=matched
    if 'table' in sample:
        tables = [n for n in all_nodes if n.get('type') == 'table']
        matrices = [[[normalize(' '.join(n.get('text', '') for n in nodes(cell))) for cell in row] for row in table['rows']] for table in tables]
        result['table_rows_and_columns'] = sample['table'] in matrices
    if 'table_data_rows' in sample:
        tables = [n for n in all_nodes if n.get('type') == 'table']
        matrices = [[[normalize(' '.join(n.get('text', '') for n in nodes(cell))) for cell in row] for row in table['rows']] for table in tables]
        expected_rows = sample['table_data_rows']
        result['table_data_rows'] = any(matrix[start:start+len(expected_rows)] == expected_rows for matrix in matrices for start in range(len(matrix)))
    if 'underline' in sample:
        underlined = normalize(' '.join(n.get('text', '') for n in all_nodes if 'underline' in n.get('marks', [])))
        result['underline_preserved'] = normalize(sample['underline']) == underlined
    if 'blanks' in sample:
        result['blank_numbers_preserved'] = sorted(n['number'] for n in all_nodes if n.get('type') == 'blank') == sample['blanks']
    if 'blank_contexts' in sample:
        def matches_gap(expected):
            for node in all_nodes:
                runs=node.get('runs',[])
                for index,run in enumerate(runs):
                    if run.get('type')=='blank' and run['number']==expected['number']:
                        before=normalize(' '.join(r.get('text','') for r in runs[:index]))
                        after=normalize(' '.join(r.get('text','') for r in runs[index+1:]))
                        # Anchor words verify placement independently of source
                        # punctuation, which is outside this selected check.
                        trim=lambda text: text.strip('.,;:!? ')
                        if trim(before).endswith(trim(expected['before'])) and trim(after).startswith(trim(expected['after'])):
                            return True
            return False
        result['blank_positions_preserved']=all(matches_gap(expected) for expected in sample['blank_contexts'])
    if 'insertions' in sample:
        result['insertion_markers_preserved'] = [n['number'] for n in all_nodes if n.get('type') == 'insertionMarker'] == sample['insertions']
    if 'reading_order' in sample:
        positions = [plain.find(normalize(text)) for text in sample['reading_order']]
        result['reading_order'] = all(p >= 0 for p in positions) and positions == sorted(positions)
    if 'list_type' in sample:
        result['list_structure'] = any(node.get('type') == sample['list_type'] for node in all_nodes)
    for mark, texts in sample.get('marked', {}).items():
        marked_text = normalize(' '.join(node.get('text', '') for node in all_nodes if mark in node.get('marks', [])))
        result[f'{mark}_preserved'] = all(normalize(text) in marked_text for text in texts)
    cells = [cell for node in all_nodes if node.get('type') == 'table' for row in node['rows'] for cell in row]
    if 'field_pairs' in sample:
        candidates=[' '.join(n.get('text','') for n in nodes(row)) for table in all_nodes if table.get('type')=='table' for row in table['rows']]
        candidates += [' '.join(n.get('text','') for n in nodes(block)) for doc in documents for block in doc['blocks'] if block.get('type')=='paragraph']
        fold=lambda text: ''.join(re.findall(r'[a-z0-9]+',text.lower()))
        result['field_values_in_correct_rows']=all(any(fold(label) in fold(candidate) and fold(value) in fold(candidate) for candidate in candidates) for label,value in sample['field_pairs'])
    if 'selected_choices' in sample:
        paragraphs=[normalize(''.join(run.get('text','') for run in block['runs'])) for doc in documents for block in doc['blocks'] if block.get('type')=='paragraph']
        fold=lambda text: ''.join(re.findall(r'[a-z0-9]+',text.lower()))
        def choices_match(expected):
            candidates=[text for text in paragraphs if fold(text).startswith(fold(expected['label']))]
            return any(all(re.search(r'\[X\]\s*'+re.escape(option)+r'(?!\w)',text,re.I) for option in expected['selected']) and all(re.search(r'\[ \]\s*'+re.escape(option)+r'(?!\w)',text,re.I) for option in expected['unselected']) for text in candidates)
        result['checkbox_states_preserved']=all(choices_match(expected) for expected in sample['selected_choices'])
    cell_text = lambda cell: normalize(' '.join(node.get('text', '') for node in nodes(cell)))
    if 'same_cell' in sample:
        result['multiline_same_cell'] = any(all(normalize(text) in cell_text(cell) for text in sample['same_cell']) for cell in cells)
    if 'spans' in sample:
        result['merged_cells_preserved'] = all(any(normalize(span['text']) in cell_text(cell) and all(cell.get(key, 1) == span[key] for key in ('rowspan', 'colspan') if key in span) for cell in cells) for span in sample['spans'])
    result['warnings'] = [warning for doc in documents for warning in doc.get('warnings', [])]
    result['passed'] = not result['missing_text'] and not result['warnings'] and all(v for k, v in result.items() if isinstance(v, bool))
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default='.local/vision-smoke')
    parser.add_argument('--model', default='qwen3-vl:4b-instruct-q4_K_M')
    parser.add_argument('--context', type=int, default=4096)
    parser.add_argument('--timeout', type=int, default=180)
    parser.add_argument('--prepare-only', action='store_true')
    parser.add_argument('--sample', action='append')
    parser.add_argument('--extended', action='store_true')
    parser.add_argument('--real-samples', action='store_true')
    parser.add_argument('--manifest', help='External case JSON; image paths are relative to that file')
    args = parser.parse_args()
    folder = Path(args.output).resolve()
    folder.mkdir(parents=True, exist_ok=True)
    if args.manifest:
        manifest_file = Path(args.manifest).resolve()
        samples = json.loads(manifest_file.read_text(encoding='utf8'))
        for sample in samples:
            sample['path'] = (manifest_file.parent / sample['path']).resolve()
            if sample.get('paths'):
                sample['paths'] = [(manifest_file.parent / p).resolve() for p in sample['paths']]
    else:
        samples = generate_samples(folder)
    if args.extended:
        from toeic_vision_cases import generate_extended_samples
        samples.extend(generate_extended_samples(folder))
    if args.real_samples:
        from toeic_vision_cases import local_scan_samples
        samples.extend(local_scan_samples(folder, ROOT))
    if args.sample:
        unknown = set(args.sample) - {sample['name'] for sample in samples}
        if unknown:
            parser.error(f'Unknown samples: {sorted(unknown)}')
        samples = [sample for sample in samples if sample['name'] in args.sample]
    manifest = [{key: str(value) if isinstance(value, Path) else [str(p) for p in value] if key == 'paths' else value for key, value in sample.items()} for sample in samples]
    (folder / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding='utf8')
    if args.prepare_only:
        print(json.dumps({'samples': [s['name'] for s in samples], 'output': str(folder)}), flush=True)
        return 0
    os.environ.update(PDF_AI_VISION_MODEL=args.model, PDF_AI_CONTEXT=str(args.context), PDF_AI_TIMEOUT=str(args.timeout), PDF_AI_VISION_RETRIES='0')
    import vision_document as vision
    from jsonschema import Draft202012Validator
    Draft202012Validator.check_schema(vision.RESPONSE_SCHEMA)
    original_post = vision.post_json
    metrics = []
    active_page = 1
    def measured_post(base, route, payload, timeout):
        result = original_post(base, route, payload, timeout)
        if route == '/api/chat':
            (folder / f"{sample['name']}.call-{len(metrics)-before+1}.raw.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding='utf8')
            (folder / f"{sample['name']}.raw.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding='utf8')
            if sample.get('paths'):
                (folder / f"{sample['name']}.page-{active_page}.raw.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding='utf8')
            instruction=payload['messages'][1]['content']
            scope='focused-chat' if 'Read this chat in visual TOP-TO-BOTTOM order' in instruction else 'focused-gaps' if 'Read this text-completion document' in instruction else 'focused-table' if 'compact matrix of' in instruction else 'focused-line' if 'complete printed line exactly' in instruction else 'focused-choice' if 'Read this source checkbox row.' in instruction else 'focused-offers' if 'Read this advertisement as independently headed offers' in instruction else 'page'
            if scope!='page':
                (folder / f"{sample['name']}.call-{len(metrics)-before+1}.{scope}.jpg").write_bytes(base64.b64decode(payload['messages'][1]['images'][0]))
            metrics.append({**{key: result.get(key) for key in ['done_reason', 'prompt_eval_count', 'eval_count', 'total_duration', 'load_duration', 'eval_duration']}, 'context': payload['options']['num_ctx'], 'output_limit': payload['options']['num_predict'],'scope':scope})
        return result
    vision.post_json = measured_post
    logging.basicConfig(level=logging.INFO)
    stop = threading.Event()
    memory = []
    def monitor():
        while not stop.is_set():
            try:
                text = subprocess.check_output(['nvidia-smi', '--query-gpu=memory.used', '--format=csv,noheader,nounits'], text=True, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                memory.append(int(text.strip().splitlines()[0]))
            except (OSError, ValueError, subprocess.SubprocessError):
                pass
            stop.wait(1)
    thread = threading.Thread(target=monitor, daemon=True)
    thread.start()
    report = {'model': args.model, 'context': args.context, 'max_context': int(os.getenv('PDF_AI_MAX_CONTEXT', '8192')), 'ocr_reference_configured': bool(os.getenv('TESSDATA_PREFIX')) and os.getenv('PDF_AI_OCR_HINTS', 'true').lower() == 'true', 'fixture_origin': 'external manifest; manually audited source checkpoints' if args.manifest else 'synthetic ground truth plus manually audited local-scan checkpoints' if args.real_samples else 'generated synthetic documents', 'samples': []}
    try:
        for sample in samples:
            started = time.monotonic()
            before = len(metrics)
            result = {'name': sample['name'], 'label': sample.get('label', sample['name']), 'origin': sample.get('origin', 'synthetic'), 'evaluation_scope': sample.get('evaluation_scope', 'known text, structure and selected formatting; not every visual detail')}
            try:
                merged = []
                for active_page, source in enumerate(sample.get('paths', [sample['path']]), 1):
                    hint = ('Previous page document context for continuation only; do not copy it again:\n' + json.dumps(merged[-1]['document'], ensure_ascii=False)[-2000:]) if merged else ''
                    page_value = vision.extract_documents(source, source_url=f"/media/test/{source.name}", text_hint=hint)
                    if sample.get('paths'):
                        (folder / f"{sample['name']}.page-{active_page}.json").write_text(json.dumps(page_value, indent=2, ensure_ascii=False), encoding='utf8')
                    for item in page_value['documents']:
                        if item['continuation']:
                            if not merged:
                                raise ValueError('Continuation has no preceding document')
                            merged[-1]['document']['blocks'].extend(item['document']['blocks'])
                            merged[-1]['document'].setdefault('warnings', []).extend(item['document'].get('warnings', []))
                        else:
                            merged.append(copy.deepcopy(item))
                value = {'documents': merged}
                vision.validate_response(value)
                result.update(schema_valid=True, checks=checks(value, sample))
                (folder / f"{sample['name']}.json").write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding='utf8')
                tiptap = [vision.document_to_tiptap(item['document']) for item in value['documents']]
                (folder / f"{sample['name']}.tiptap.json").write_text(json.dumps(tiptap, indent=2, ensure_ascii=False), encoding='utf8')
            except Exception as exc:
                result.update(schema_valid=False, error=str(exc))
            result['wall_seconds'] = round(time.monotonic() - started, 3)
            result['inference'] = metrics[before:]
            report['samples'].append(result)
            (folder / 'report.json').write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding='utf8')
            print(json.dumps(result, ensure_ascii=False), flush=True)
    finally:
        stop.set()
        thread.join(timeout=3)
    report['sampled_total_gpu_memory_mib'] = {'min': min(memory) if memory else None, 'max': max(memory) if memory else None, 'note': 'whole GPU including other services; sampled every second'}
    report['passed'] = all(s.get('schema_valid') and s['checks']['passed'] for s in report['samples'])
    report['summary'] = {'total': len(report['samples']), 'passed': sum(bool(s.get('schema_valid') and s['checks']['passed']) for s in report['samples']), 'extraction_errors': sum(not s.get('schema_valid') for s in report['samples'])}
    (folder / 'report.json').write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding='utf8')
    print(json.dumps({'passed': report['passed'], 'report': str(folder / 'report.json')}), flush=True)
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
