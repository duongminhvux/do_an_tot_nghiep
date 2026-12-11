import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {renderRichText, validateTiptap} from '../packages/shared-types/src/toeic-document.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const folder = path.resolve(process.argv[2] || '.local/vision-smoke');
const report = JSON.parse(fs.readFileSync(path.join(folder, 'report.json'), 'utf8'));
const manifestPath = path.join(folder, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : [];
const css = fs.readFileSync(path.join(root, 'packages/shared-types/src/toeic-rich-text.css'), 'utf8');
const labels = {schedule: 'Lịch có chữ gạch chân', invoice: 'Hóa đơn', email: 'Email', part6: 'Part 6 — chỗ trống 131–134'};
const escape = value => String(value).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
const style = `${css}
*{box-sizing:border-box}body{margin:0;background:#f1f5f9;color:#172033;font-family:Arial,sans-serif;font-size:17px}main{max-width:1100px;margin:28px auto;padding:0 24px}header{margin-bottom:22px}h1{font-size:24px;margin:0 0 9px}.caption{font-size:14px;color:#64748b;line-height:1.5}.card{background:white;border:1px solid #dbe2ea;border-radius:12px;margin:18px 0;padding:22px 28px}.label{font-size:12px;letter-spacing:.07em;color:#0f766e;font-weight:700;text-transform:uppercase;padding-bottom:12px;border-bottom:1px solid #e2e8f0;margin-bottom:16px}.toeic-rich-text{font-size:17px;line-height:1.7}.toeic-rich-text table{margin:16px 0}.error{background:#fffbeb;border:1px solid #fcd34d;color:#92400e;padding:16px;border-radius:10px;font-size:14px;line-height:1.6}a{color:#0f766e}
`;
const wrap = body => `<!doctype html><html lang="vi"><meta charset="utf-8"><title>Kết quả dựng lại từ JSON AI</title><style>${style}</style><main>${body}</main></html>`;
let cards = '';
for (const sample of report.samples) {
  if (!/^[a-z][a-z0-9_-]{0,80}$/.test(sample.name)) throw new Error('Invalid sample name');
  const label = escape(labels[sample.name] || sample.label || sample.name);
  const target = path.join(folder, `${sample.name}.tiptap.json`);
  const reference = manifest.find(item => item.name === sample.name);
  const sourceLink = /^https?:\/\//.test(reference?.source_url || '')
    ? `<p class="caption">Nguồn: <a href="${escape(reference.source_url)}" target="_blank" rel="noopener noreferrer">PDF công khai</a> · Trang ${escape(Array.isArray(reference.page) ? reference.page.join(', ') : reference.page || '')}</p>` : '';
  const sources = (reference?.paths || (reference?.path ? [reference.path] : [])).map(source => path.basename(source));
  const sourcePreview = sources.length ? `<details><summary>Đối chiếu ảnh nguồn</summary>${sources.map(source => `<a href="${escape(source)}" target="_blank"><img src="${escape(source)}" alt="Ảnh nguồn ${label}" style="max-width:100%;max-height:650px;object-fit:contain;display:block;margin:12px auto"></a>`).join('')}</details>` : '';
  let card;
  if (sample.schema_valid && fs.existsSync(target)) {
    const docs = JSON.parse(fs.readFileSync(target, 'utf8'));
    const content = docs.map(doc => renderRichText(validateTiptap(doc))).join('<hr>');
    const status = sample.checks?.passed ? 'Đạt các kiểm tra đã chọn' : 'Cần kiểm tra lại nội dung/định dạng';
    const failed = Object.entries(sample.checks || {}).filter(([, value]) => value === false).map(([key]) => key);
    const missing = sample.checks?.missing_text || [];
    const extraction = JSON.parse(fs.readFileSync(path.join(folder, `${sample.name}.json`), 'utf8'));
    const actualTypes = extraction.documents.map(item => item.document.documentType).join(', ');
    const expectedTypes = reference?.allowed_document_types?.map(types => types.join('/')) || reference?.types || reference?.allowed_types || (reference?.type ? [reference.type] : []);
    card = `<section class="card" id="${sample.name}"><div class="label">${label} · ${status}</div><div class="caption">${escape(sample.origin || 'synthetic')} · ${sample.wall_seconds}s${failed.length ? ` · Chưa đạt: ${escape(failed.join(', '))}` : ''}<br>Loại nhận diện: ${escape(actualTypes)}${expectedTypes.length ? ` · Loại đối chiếu: ${escape(expectedTypes.join(', '))}` : ''}${missing.length ? `<br>Chưa tìm thấy: ${escape(missing.join(' | '))}` : ''}</div>${sourcePreview}<div class="toeic-rich-text">${content}</div></section>`;
  } else {
    card = `<section class="error" id="${sample.name}"><strong>${label}: chưa có bản dựng hợp lệ.</strong><br>${escape(sample.error || 'Extraction failed')}${sourcePreview}</section>`;
  }
  card = sourceLink + (sample.review_notes?.length ? `<div class="error">${sample.review_notes.map(escape).join('<br>')}</div>` : '') + card;
  cards += card;
  fs.writeFileSync(path.join(folder, `rendered-${sample.name}.html`), wrap(card));
}
const passed = report.samples.filter(sample => sample.schema_valid && sample.checks?.passed).length;
const intro = `<header><h1>Kết quả dựng lại từ JSON AI</h1><div class="caption">Dùng Tiptap JSON và CSS của dự án. Nội dung được giữ nguyên từ kết quả nhận diện AI.<br>${passed}/${report.samples.length} mẫu đạt các kiểm tra đã chọn. Các mẫu scan thật chỉ được chấm theo mốc nội dung, không phải toàn bộ bản chép.</div><p>${report.samples.map(sample => `<a href="#${escape(sample.name)}">${escape(labels[sample.name] || sample.label || sample.name)}</a>`).join(' · ')}</p></header>`;
const output = path.join(folder, 'rendered-preview.html');
fs.writeFileSync(output, wrap(intro + cards));
console.log(output);
