"""Seal and run an image-only holdout without feeding labels to the extractor.

All data stays in a local evaluation directory. No database or training writes.
"""
import argparse
from collections import Counter
import hashlib
import html
import json
import math
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import urllib.request

ROOT = Path(__file__).resolve().parents[1]


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def read(path):
    return json.loads(Path(path).read_text(encoding='utf8'))


def write(path, value):
    Path(path).write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding='utf8')


def validate_cases(folder):
    cases = read(folder / 'cases.json')
    names, groups = set(), {}
    excluded = set(read(folder / 'excluded-sources.json'))
    for case in cases:
        name = case['name']
        if name in names:
            raise ValueError(f'Duplicate case: {name}')
        names.add(name)
        source = case['source_sha256']
        if source in excluded:
            raise ValueError(f'Source previously used for development: {name}')
        split = case['split']
        if split not in {'train', 'validation', 'test'}:
            raise ValueError(f'Invalid split: {name}')
        if source in groups and groups[source] != split:
            raise ValueError(f'Source crosses splits: {name}')
        groups[source] = split
        if digest(folder / case['path']) != case['image_sha256']:
            raise ValueError(f'Image changed: {name}')
        source_path = (folder / case['source_path']).resolve()
        if digest(source_path) != source:
            raise ValueError(f'Source changed: {name}')
        if not case.get('texts') or not case.get('annotation_status') == 'source_audited_checkpoints':
            raise ValueError(f'Missing audited checkpoints: {name}')
    return cases


def seal(folder):
    if (folder / 'seal.json').exists():
        raise ValueError('Dataset already sealed; create a new version to revise labels')
    cases = validate_cases(folder)
    write(folder / 'seal.json', {
        'cases_sha256': digest(folder / 'cases.json'),
        'excluded_sources_sha256': digest(folder / 'excluded-sources.json'),
        'case_count': len(cases),
        'source_count': len({c['source_sha256'] for c in cases}),
        'split_policy': 'Every crop and degradation of a source PDF stays in the same split. This version is test only; never export it to training.',
        'gold_scope': 'Manually source-audited checkpoints and selected structure, not a fully verified interchange transcription. Not training labels.',
    })


def verify(folder, baseline=False):
    seal_data = read(folder / 'seal.json')
    if digest(folder / 'cases.json') != seal_data['cases_sha256'] or digest(folder / 'excluded-sources.json') != seal_data['excluded_sources_sha256']:
        raise ValueError('Sealed dataset labels or exclusions changed')
    cases = validate_cases(folder)
    if len(cases) != seal_data['case_count']:
        raise ValueError('Case count changed')
    if baseline:
        for name, expected in read(folder / 'baseline/manifest.json')['files'].items():
            if digest(ROOT / name) != expected:
                raise ValueError(f'Frozen baseline file changed: {name}')
    return cases


def classification_trace(run, case):
    """Compare the last complete page response with the saved normalized result."""
    final_path = run / f"{case['name']}.json"
    if not final_path.exists():
        return None
    page_types = None
    calls = sorted(run.glob(f"{case['name']}.call-*.raw.json"),
                   key=lambda path: int(re.search(r'\.call-(\d+)\.', path.name)[1]))
    for path in calls:
        try:
            response = read(path)
            if response.get('done_reason') == 'length':
                continue
            value = json.loads(response['message']['content'])
            if 'documents' in value:
                page_types = [item['document']['documentType'] for item in value['documents']]
        except (ValueError, KeyError, TypeError):
            continue
    if page_types is None:
        return None
    final_types = [item['document']['documentType'] for item in read(final_path)['documents']]
    allowed = case.get('allowed_document_types') or (
        [case['allowed_types']] if case.get('allowed_types') else [[kind] for kind in case.get('types', [case.get('type')])])
    matches = lambda kinds: len(kinds) == len(allowed) and all(kind in options for kind, options in zip(kinds, allowed))
    return {'last_complete_page_types': page_types, 'normalized_types': final_types,
            'normalization_lost_correct_type': matches(page_types) and not matches(final_types),
            'normalization_corrected_type': not matches(page_types) and matches(final_types)}


def summarize(folder, run):
    cases = verify(folder)
    by_name = {c['name']: c for c in cases}
    report = read(run / 'report.json')
    categories, groups, variants, rows, duration = Counter(), {}, {}, [], []
    text_counts = {'assessed': 0, 'matched': 0, 'missing': 0, 'unassessed': 0}
    fields = {
        'document_count': 'document_count', 'document_type': 'document_type',
        'reading_order': 'reading_order', 'table_rows_and_columns': 'table',
        'table_data_rows': 'table', 'field_values_in_correct_rows': 'field_association',
        'section_content_association': 'section_association',
        'blank_numbers_preserved': 'blanks', 'blank_positions_preserved': 'blanks',
        'insertion_markers_preserved': 'insertions', 'list_structure': 'lists',
        'checkbox_states_preserved': 'checkboxes',
    }
    for sample in report['samples']:
        case = by_name[sample['name']]
        checks = sample.get('checks', {})
        failures = {fields.get(key, key) for key, value in checks.items() if value is False and key != 'passed'}
        if not sample.get('schema_valid'):
            failures.add('extraction_error')
        missing = checks.get('missing_text', [])
        if missing:
            failures.add('text_checkpoints')
            if any(any(char.isdigit() for char in text) for text in missing):
                failures.add('numeric_checkpoints')
        if checks.get('warnings'):
            failures.add('review_warning')
        categories.update(failures)
        inference = sample.get('inference', [])
        focused = sum(call.get('scope', '').startswith('focused-') for call in inference)
        pages = sum(call.get('scope') == 'page' for call in inference)
        passed = bool(sample.get('schema_valid') and checks.get('passed'))
        if sample.get('schema_valid'):
            text_counts['assessed'] += len(case['texts'])
            text_counts['missing'] += len(missing)
            text_counts['matched'] += len(case['texts']) - len(missing)
        else:
            text_counts['unassessed'] += len(case['texts'])
        variant = case.get('variant', 'original')
        variant_group = variants.setdefault(variant, {'total': 0, 'passed': 0})
        variant_group['total'] += 1
        variant_group['passed'] += int(passed)
        row = {'name': sample['name'], 'passed': passed, 'tags': case['tags'],
               'variant': variant,
               'failures': sorted(failures), 'missing_text': missing,
               'warnings': checks.get('warnings', []), 'error': sample.get('error'),
               'wall_seconds': sample['wall_seconds'], 'successful_provider_calls': len(inference),
               'focused_rereads': focused, 'page_rereads': max(0, pages - len(case.get('paths', [case['path']]))) }
        row['classification_trace'] = classification_trace(run, case)
        rows.append(row)
        duration.append(sample['wall_seconds'])
        for tag in case['tags']:
            group = groups.setdefault(tag, {'total': 0, 'passed': 0})
            group['total'] += 1
            group['passed'] += int(passed)
    ordered = sorted(duration)
    summary = {'dataset_sha256': digest(folder / 'cases.json'), 'evaluated': len(rows),
               'verification_method': report.get('verification_method','Một lượt chạy được ghi trong report.json.'),
               'timing_scope': report.get('timing_scope','Thời gian từng mẫu gồm OCR, nạp model, xử lý và validation.'),
               'source_reports': report.get('source_reports',[]),
               'expected': len(cases), 'complete': len(rows) == len(cases) and {r['name'] for r in rows} == set(by_name),
               'passed': sum(r['passed'] for r in rows), 'failure_counts': dict(categories),
               'by_tag': groups, 'by_variant': variants, 'source_pdf_groups': len({c['source_sha256'] for c in cases}),
               'text_checkpoint_counts': text_counts,
               'latency_seconds': {'median': statistics.median(duration) if duration else None,
               'p95': ordered[max(0, math.ceil(.95 * len(ordered)) - 1)] if ordered else None},
               'successful_provider_calls': sum(r['successful_provider_calls'] for r in rows),
               'focused_rereads': sum(r['focused_rereads'] for r in rows),
               'page_rereads': sum(r['page_rereads'] for r in rows),
               'correct_type_lost_after_extraction': sum(bool((r['classification_trace'] or {}).get('normalization_lost_correct_type')) for r in rows),
               'limitations': ['Selected checkpoints, not full transcription or pixel fidelity.',
                   'Text checkpoints retain case and punctuation after whitespace normalization; formatting-only differences may fail.',
                   'Missing numeric checkpoints do not distinguish omissions from incorrect numbers.',
                   'Only successful provider responses are counted; transport failures remain in inference.log.',
                   'Related crops and degraded variants are correlated; image count is not independent-document count.',
                   'Once used to guide fixes, these samples become regression data, not a fresh holdout.'], 'cases': rows}
    write(run / 'evaluation.json', summary)
    lines = ['# TOEIC Vision: frozen baseline evaluation', '',
             f"{summary['passed']}/{len(rows)} images passed selected checkpoints; complete: {summary['complete']}.", '',
             '| Case | Result | Failures | Seconds | Focused rereads |', '| --- | --- | --- | ---: | ---: |']
    lines += [f"| {r['name']} | {'PASS' if r['passed'] else 'FAIL'} | {', '.join(r['failures'])} | {r['wall_seconds']} | {r['focused_rereads']} |" for r in rows]
    lines += ['', '## Limits', '', *['- ' + text for text in summary['limitations']]]
    (run / 'evaluation.md').write_text('\n'.join(lines) + '\n', encoding='utf8')
    render_summary(run, summary)
    return summary


def render_summary(run, summary):
    escape = lambda value: html.escape(str(value), quote=True)
    labels = {'document_type':'Loại tài liệu', 'document_count':'Số tài liệu',
              'text_checkpoints':'Mốc văn bản', 'numeric_checkpoints':'Mốc chứa số',
              'table':'Ô và hàng của bảng', 'blanks':'Chỗ trống Part 6',
              'reading_order':'Thứ tự đọc', 'extraction_error':'Không trích xuất được',
              'field_association':'Ghép nhãn và giá trị', 'review_warning':'Cảnh báo cần duyệt',
              'insertions':'Vị trí chèn câu', 'lists':'Danh sách', 'checkboxes':'Ô chọn'}
    rows = ''.join(f'<tr><td><a href="rendered-{escape(row["name"])}.html">{escape(row["name"])}</a></td>'
                   f'<td>{"Đạt" if row["passed"] else "Chưa đạt"}</td>'
                   f'<td>{escape(", ".join(labels.get(key,key) for key in row["failures"]))}</td>'
                   f'<td>{row["wall_seconds"]}</td></tr>' for row in summary['cases'])
    bars = ''.join(f'<div class="bar"><span>{escape(labels.get(key,key))}: {count}</span>'
                   f'<progress value="{count}" max="{max(1,summary["evaluated"])}"></progress></div>'
                   for key,count in sorted(summary['failure_counts'].items(),key=lambda item:-item[1]))
    variants = ''.join(f'<li>{escape(key)}: {value["passed"]}/{value["total"]}</li>' for key,value in summary['by_variant'].items())
    page = f'''<!doctype html><html lang="vi"><meta charset="utf-8"><title>Đánh giá TOEIC Vision</title>
<style>body{{font:16px/1.6 Arial,sans-serif;background:#f1f5f9;color:#172033;margin:0}}main{{max-width:1050px;margin:auto;padding:30px}}section{{background:white;padding:24px;margin:20px 0;border-radius:12px}}table{{width:100%;border-collapse:collapse}}th,td{{text-align:left;padding:9px;border-bottom:1px solid #ddd}}a{{color:#0f766e}}.bar{{display:flex;justify-content:space-between;gap:15px;margin:10px 0}}progress{{width:45%;accent-color:#0f766e}}small{{color:#64748b}}</style>
<main><h1>Đánh giá phiên bản đã chốt</h1><p><strong>{summary['passed']}/{summary['evaluated']} trường hợp đạt các tiêu chí đã chọn.</strong>
Đã chạy đủ bộ: {"Có" if summary['complete'] else "Chưa"}. Có {summary['source_pdf_groups']} nhóm PDF nguồn.</p>
<p><a href="rendered-preview.html">Xem bản dựng và ảnh gốc</a> · <a href="evaluation.json">Báo cáo JSON</a></p>
<p><small>{escape(summary['verification_method'])}</small></p>
<section><h2>Ảnh gốc và biến thể</h2><ul>{variants}</ul><small>Biến thể cùng nguồn có liên hệ với nhau; không phải các tài liệu độc lập.</small></section>
<section><h2>Số trường hợp gặp từng nhóm lỗi</h2>{bars}<small>Một trường hợp có thể thuộc nhiều nhóm lỗi.</small>
<p>Có {summary['correct_type_lost_after_extraction']} trường hợp raw JSON có loại tài liệu đạt tiêu chí nhưng bước chuẩn hóa đổi sang loại chưa đạt.</p></section>
<section><h2>Thời gian và đọc lại</h2><p>Median: {summary['latency_seconds']['median']} giây; p95: {summary['latency_seconds']['p95']} giây.
Đọc lại cả vùng: {summary['page_rereads']}; đọc lại vùng tập trung: {summary['focused_rereads']}.</p><small>{escape(summary['timing_scope'])}</small></section>
<section><h2>Từng trường hợp</h2><table><tr><th>Mẫu</th><th>Kết quả</th><th>Nhóm lỗi</th><th>Giây</th></tr>{rows}</table></section>
<section><h2>Phạm vi kết luận</h2><p>Đây là mốc văn bản và cấu trúc đã đối chiếu nguồn, chưa phải bản chép toàn văn hay kiểm tra độ giống từng điểm ảnh.
Kiểm tra văn bản giữ yêu cầu về chữ hoa và dấu câu sau khi chuẩn hóa khoảng trắng; khác biệt cách trình bày cũng có thể làm mẫu chưa đạt.
Nhãn do agent đối chiếu ảnh và text layer; chưa có người duyệt độc lập. Bộ này được giữ ngoài dữ liệu train.</p>
<p>Nếu dùng lỗi trong bộ này để điều chỉnh code hoặc prompt, cần tài liệu mới để đánh giá độc lập lần tiếp theo.</p></section></main></html>'''
    (run/'evaluation.html').write_text(page,encoding='utf8')


def run_baseline(folder, model):
    cases = verify(folder, baseline=True)
    run = folder / 'runs/baseline'
    run.mkdir(parents=True, exist_ok=False)
    with urllib.request.urlopen('http://localhost:11434/api/tags', timeout=15) as response:
        models = json.load(response)['models']
    installed = next((m for m in models if m['name'] == model), None)
    if not installed:
        raise ValueError(f'Model not installed: {model}')
    write(run / 'runtime.json', {'model': installed, 'python': sys.version,
        'dataset_sha256': digest(folder / 'cases.json'), 'baseline_sha256': digest(folder / 'baseline/manifest.json'),
        'environment': {key: value for key, value in os.environ.items() if key.startswith('PDF_AI_') or key == 'TESSDATA_PREFIX'}})
    # The existing extractor receives only each source image. No checkpoint text
    # or gold fields are passed to it. The runner scores after extraction.
    with (run / 'inference.log').open('w', encoding='utf8') as log:
        result = subprocess.run([sys.executable, '-X', 'utf8', str(ROOT / 'scripts/test-toeic-vision.py'),
            '--manifest', str(folder / 'cases.json'), '--output', str(run), '--model', model],
            cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
    verify(folder, baseline=True)
    write(run / 'exit.json', {'exit_code': result.returncode})
    summary = summarize(folder, run)
    # Renderer expects source images next to the generated HTML.
    import shutil
    for case in cases:
        shutil.copyfile(folder / case['path'], run / Path(case['path']).name)
    subprocess.run(['node', str(ROOT / 'scripts/render-toeic-vision.mjs'), str(run)], cwd=ROOT, check=True)
    print(json.dumps({k: v for k, v in summary.items() if k != 'cases'}, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['seal', 'verify', 'run', 'summarize'])
    parser.add_argument('folder', type=Path)
    parser.add_argument('--model', default='qwen3-vl:4b-instruct-q4_K_M')
    parser.add_argument('--run-name', default='baseline', help='Existing run to summarize')
    parser.add_argument('--baseline-code', action='store_true', help='Also verify the current code matches the original baseline snapshot')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z][a-z0-9_-]{0,80}', args.run_name):parser.error('Invalid run name')
    if args.action!='summarize' and args.run_name!='baseline':parser.error('--run-name applies only to summarize')
    folder = args.folder.resolve()
    if args.action == 'seal': seal(folder)
    elif args.action == 'verify': print(json.dumps({'verified': len(verify(folder, baseline=args.baseline_code))}))
    elif args.action == 'run': run_baseline(folder, args.model)
    else: summarize(folder, folder / 'runs' / args.run_name)


if __name__ == '__main__':
    main()
