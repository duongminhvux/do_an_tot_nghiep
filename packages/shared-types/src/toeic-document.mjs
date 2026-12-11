// Versioned source format and the deterministic, browser-independent rendering contract.
export const DOCUMENT_TYPES = ['ARTICLE', 'EMAIL', 'LETTER', 'MESSAGE', 'NOTICE', 'ADVERTISEMENT', 'INVOICE', 'RECEIPT', 'TICKET', 'SCHEDULE', 'FORM', 'FORUM', 'MEMO', 'MENU', 'OTHER'];
export const PASSAGE_TYPES = ['TEXT', 'CHAT', ...DOCUMENT_TYPES];
export const TABLE_VARIANTS = ['plain', 'bordered', 'key-value', 'striped'];
const MARKS = ['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript'];
const ALIGN = ['left', 'center', 'right', 'justify'];
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
const safeUrl = (v) => typeof v === 'string' && (/^https?:\/\/[^\s<>"']+$/i.test(v) || /^\/(?!\/)[^\s<>"']+$/.test(v));
const positive = (v) => Number.isInteger(v) && v > 0 && v <= 1000;
const keys = (v, allowed) => assert(Object.keys(v).every(k => allowed.includes(k)), `Unknown document field: ${Object.keys(v).filter(k => !allowed.includes(k)).join(', ')}`);

export function validateDocument(value) {
  assert(object(value), 'Document must be an object');
  keys(value, ['schemaVersion', 'documentType', 'blocks', 'warnings']);
  assert(value.schemaVersion === 1 && DOCUMENT_TYPES.includes(value.documentType), 'Unsupported document version/type');
  let count = 0;
  const runs = (items) => {
    assert(Array.isArray(items), 'Text runs must be an array');
    for (const r of items) {
      assert(object(r), 'Invalid text run');
      keys(r, ['text', 'marks', 'type', 'number']);
      if (r.type === 'blank' || r.type === 'insertionMarker') assert(positive(r.number), 'Invalid marker number');
      else if (r.type === 'hardBreak') keys(r, ['type']);
      else {
        assert(r.type === undefined && typeof r.text === 'string', 'Invalid text');
        assert(!r.marks || Array.isArray(r.marks) && r.marks.every(m => MARKS.includes(m)), 'Invalid inline mark');
      }
    }
  };
  const blocks = (items, depth = 0) => {
    assert(Array.isArray(items) && depth < 12, 'Invalid document nesting');
    for (const b of items) {
      assert(++count <= 5000 && object(b), 'Document is too large');
      const fields = {paragraph: ['type', 'runs', 'align'], heading: ['type', 'runs', 'align', 'level'], table: ['type', 'variant', 'rows'], bulletList: ['type', 'items'], orderedList: ['type', 'items', 'start'], image: ['type', 'src', 'alt'], blank: ['type', 'number'], insertionMarker: ['type', 'number']};
      keys(b, fields[b.type] || ['type']);
      if (['paragraph', 'heading'].includes(b.type)) {
        runs(b.runs);
        assert(!b.align || ALIGN.includes(b.align), 'Invalid text alignment');
        if (b.type === 'heading') assert(Number.isInteger(b.level) && b.level >= 1 && b.level <= 6, 'Invalid heading');
      } else if (b.type === 'table') {
        assert(TABLE_VARIANTS.includes(b.variant || 'bordered') && Array.isArray(b.rows) && b.rows.length > 0 && b.rows.length <= 200, 'Invalid table');
        const occupied = [], widths = [];
        b.rows.forEach((row, y) => {
          assert(Array.isArray(row) && row.length <= 100, 'Invalid table row');
          occupied[y] ||= [];
          let x = 0;
          for (const c of row) {
            assert(object(c), 'Invalid table cell');
            keys(c, ['header', 'runs', 'paragraphs', 'rowspan', 'colspan', 'align']);
            const rs = c.rowspan ?? 1, cs = c.colspan ?? 1;
            assert(positive(rs) && positive(cs) && y + rs <= b.rows.length && cs <= 100, 'Invalid table span');
            assert(c.header === undefined || typeof c.header === 'boolean', 'Invalid header cell');
            assert(!c.align || ALIGN.includes(c.align), 'Invalid cell alignment');
            assert(!(c.runs && c.paragraphs), 'Cell must use runs or paragraphs');
            assert(c.runs !== undefined || c.paragraphs !== undefined, 'Table cell content is missing');
            if (c.paragraphs) {
              assert(c.paragraphs.every(p => p.type === 'paragraph'), 'Cells contain paragraphs only');
              blocks(c.paragraphs, depth + 1);
            } else runs(c.runs || []);
            while (occupied[y][x]) x++;
            assert(x + cs <= 100, 'Table is too wide');
            for (let yy = y; yy < y + rs; yy++) {
              occupied[yy] ||= [];
              for (let xx = x; xx < x + cs; xx++) {
                assert(!occupied[yy][xx], 'Overlapping table cells');
                occupied[yy][xx] = true;
              }
            }
            x += cs;
          }
          widths.push(occupied[y].length);
        });
        assert(widths.every(w => w === widths[0] && w > 0) && occupied.every(row => Array.from({length: widths[0]}, (_, i) => row[i]).every(Boolean)), 'Uneven table rows');
      } else if (b.type === 'bulletList' || b.type === 'orderedList') {
        assert(Array.isArray(b.items) && b.items.length > 0, 'Invalid list');
        if (b.start !== undefined) assert(positive(b.start), 'Invalid list start');
        b.items.forEach(item => blocks(item, depth + 1));
      } else if (b.type === 'image') assert(safeUrl(b.src) && (!b.alt || typeof b.alt === 'string'), 'Invalid image URL');
      else if (b.type === 'blank' || b.type === 'insertionMarker') assert(positive(b.number), 'Invalid marker');
      else assert(['horizontalRule', 'hardBreak'].includes(b.type), 'Unsupported document block');
    }
  };
  blocks(value.blocks);
  assert(!value.warnings || Array.isArray(value.warnings) && value.warnings.every(w => typeof w === 'string'), 'Invalid warnings');
  return value;
}

export function documentToTiptap(value) {
  validateDocument(value);
  const inline = (runs) => runs.flatMap(r => {
    if (r.type === 'hardBreak') return [{type: 'hardBreak'}];
    if (r.type === 'blank' || r.type === 'insertionMarker') return [{type: r.type, attrs: {number: r.number}}];
    return r.text ? [{type: 'text', text: r.text, ...(r.marks?.length ? {marks: r.marks.map(type => ({type}))} : {})}] : [];
  });
  const convert = b => {
    const attrs = b.align ? {textAlign: b.align} : {};
    switch (b.type) {
      case 'paragraph': return {type: 'paragraph', attrs, content: inline(b.runs)};
      case 'heading': return {type: 'heading', attrs: {...attrs, level: b.level}, content: inline(b.runs)};
      case 'table': return {type: 'table', attrs: {variant: b.variant || 'bordered'}, content: b.rows.map(row => ({type: 'tableRow', content: row.map(c => ({type: c.header ? 'tableHeader' : 'tableCell', attrs: {rowspan: c.rowspan || 1, colspan: c.colspan || 1, textAlign: c.align || 'left'}, content: c.paragraphs?.length ? c.paragraphs.map(convert) : [{type: 'paragraph', content: inline(c.runs || [])}]}))}))};
      case 'bulletList': case 'orderedList': return {type: b.type, ...(b.type === 'orderedList' ? {attrs: {start: b.start || 1}} : {}), content: b.items.map(item => ({type: 'listItem', content: item.map(convert)}))};
      case 'image': return {type: 'image', attrs: {src: b.src, alt: b.alt || ''}};
      case 'blank': case 'insertionMarker': return {type: 'paragraph', content: [{type: b.type, attrs: {number: b.number}}]};
      case 'hardBreak': return {type: 'paragraph', content: [{type: 'hardBreak'}]};
      default: return {type: b.type};
    }
  };
  return validateTiptap({type: 'doc', content: value.blocks.length ? value.blocks.map(convert) : [{type: 'paragraph'}]});
}

// Validate the exact node/attribute subset supported by both the editor and renderer.
export function validateTiptap(doc) {
  let count = 0;
  const inline = ['text', 'hardBreak', 'blank', 'insertionMarker'];
  const block = ['paragraph', 'heading', 'table', 'bulletList', 'orderedList', 'horizontalRule', 'image', 'blockquote', 'codeBlock'];
  const visit = (node, parent, depth = 0) => {
    assert(object(node) && ++count <= 20000 && depth < 25, 'Invalid rich text document');
    keys(node, ['type', 'attrs', 'content', 'text', 'marks']);
    const allowed = parent === null ? ['doc'] : ['paragraph', 'heading', 'codeBlock'].includes(parent) ? inline : parent === 'table' ? ['tableRow'] : parent === 'tableRow' ? ['tableCell', 'tableHeader'] : ['bulletList', 'orderedList'].includes(parent) ? ['listItem'] : block;
    assert(allowed.includes(node.type), `Unsupported rich text node: ${node.type}`);
    const a = node.attrs || {};
    assert(object(a), 'Invalid node attributes');
    const attrKeys = {heading: ['level', 'textAlign'], paragraph: ['textAlign'], table: ['variant'], tableCell: ['rowspan', 'colspan', 'colwidth', 'textAlign', 'align'], tableHeader: ['rowspan', 'colspan', 'colwidth', 'textAlign', 'align'], image: ['src', 'alt', 'title', 'width', 'height'], blank: ['number'], insertionMarker: ['number'], orderedList: ['start', 'type'], codeBlock: ['language']};
    keys(a, attrKeys[node.type] || []);
    if (a.textAlign != null) assert(ALIGN.includes(a.textAlign), 'Invalid alignment');
    if (a.align != null) assert(ALIGN.includes(a.align), 'Invalid cell alignment');
    if (node.type === 'heading') assert(Number.isInteger(a.level) && a.level >= 1 && a.level <= 6, 'Invalid heading');
    if (node.type === 'image') assert(safeUrl(a.src), 'Invalid image URL');
    if (['blank', 'insertionMarker'].includes(node.type)) assert(positive(a.number), 'Invalid marker number');
    if (node.type === 'table') assert(!a.variant || TABLE_VARIANTS.includes(a.variant), 'Invalid table variant');
    if (['tableCell', 'tableHeader'].includes(node.type)) {
      for (const k of ['rowspan', 'colspan']) assert(a[k] == null || positive(a[k]), 'Invalid table span');
      assert(a.colwidth == null || Array.isArray(a.colwidth) && a.colwidth.every(positive), 'Invalid column widths');
    }
    if (node.type === 'orderedList') assert(a.start == null || positive(a.start), 'Invalid list start');
    if (node.type === 'text') assert(typeof node.text === 'string' && node.text.length > 0 && !node.content, 'Invalid text node');
    else assert(node.text === undefined, 'Unexpected node text');
    if (node.marks) {
      assert(node.type === 'text' && Array.isArray(node.marks), 'Invalid marks');
      node.marks.forEach(m => { assert(object(m) && [...MARKS, 'code'].includes(m.type), 'Unsupported mark'); keys(m, ['type']); });
    }
    if (node.content !== undefined) assert(Array.isArray(node.content), 'Invalid node children');
    if (['text', 'hardBreak', 'blank', 'insertionMarker', 'horizontalRule', 'image'].includes(node.type)) assert(!node.content?.length, 'Leaf node contains children');
    if (['doc', 'table', 'tableCell', 'tableHeader', 'listItem', 'bulletList', 'orderedList', 'blockquote'].includes(node.type)) assert(node.content?.length > 0, 'Missing node content');
    if (node.type === 'listItem') assert(node.content?.[0]?.type === 'paragraph', 'List items start with a paragraph');
    (node.content || []).forEach(n => visit(n, node.type, depth + 1));
  };
  visit(doc, null);
  // Reuse the occupancy validator for merged table cells.
  const tables = n => {
    if (n.type === 'table') validateDocument({schemaVersion: 1, documentType: 'OTHER', blocks: [{type: 'table', rows: n.content.map(r => (r.content || []).map(c => ({runs: [], rowspan: c.attrs?.rowspan || 1, colspan: c.attrs?.colspan || 1})))}]});
    (n.content || []).forEach(tables);
  };
  tables(doc);
  return doc;
}

export function parseRichText(value) {
  if (object(value)) return validateTiptap(value);
  if (typeof value !== 'string' || !value.trim().startsWith('{')) return null;
  return validateTiptap(JSON.parse(value));
}
export function richTextPlainText(value) {
  const doc = parseRichText(value);
  if (!doc) return String(value || '').replace(/<[^>]*>/g, ' ');
  const text = n => n.type === 'text' ? n.text : n.type === 'blank' ? `_____ [${n.attrs.number}] _____` : n.type === 'insertionMarker' ? `[${n.attrs.number}]` : (n.content || []).map(text).join(['doc', 'table', 'tableRow', 'bulletList', 'orderedList'].includes(n.type) ? '\n' : '');
  return text(doc);
}
const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export function renderRichText(value) {
  const doc = parseRichText(value);
  if (!doc) return renderLegacy(value);
  const tags = {paragraph: 'p', heading: 'h2', table: 'table', tableRow: 'tr', tableCell: 'td', tableHeader: 'th', bulletList: 'ul', orderedList: 'ol', listItem: 'li', blockquote: 'blockquote', codeBlock: 'pre'};
  const markTags = {bold: 'strong', italic: 'em', underline: 'u', strike: 's', superscript: 'sup', subscript: 'sub', code: 'code'};
  const render = n => {
    const a = n.attrs || {};
    if (n.type === 'text') return (n.marks || []).reduce((s, m) => `<${markTags[m.type]}>${s}</${markTags[m.type]}>`, escape(n.text));
    if (n.type === 'hardBreak') return '<br>';
    if (n.type === 'horizontalRule') return '<hr>';
    if (n.type === 'image') return `<img src="${escape(a.src)}" alt="${escape(a.alt)}" loading="lazy">`;
    if (n.type === 'blank' || n.type === 'insertionMarker') return `<span data-${n.type === 'blank' ? 'blank' : 'insertion-marker'}="${a.number}">${n.type === 'blank' ? `_____ [${a.number}] _____` : `[${a.number}]`}</span>`;
    const children = (n.content || []).map(render).join('');
    if (n.type === 'doc') return children;
    const tag = n.type === 'heading' ? `h${a.level}` : tags[n.type];
    const attrs = (a.textAlign ? ` style="text-align:${a.textAlign}"` : '') + (n.type === 'table' ? ` data-variant="${a.variant || 'bordered'}"` : '') + (['tableCell', 'tableHeader'].includes(n.type) ? ` rowspan="${a.rowspan || 1}" colspan="${a.colspan || 1}"` : '') + (n.type === 'orderedList' ? ` start="${a.start || 1}"` : '');
    return `<${tag}${attrs}>${children}</${tag}>`;
  };
  return render(doc);
}

// Existing HTML is read through a conservative allowlist; no browser API is needed.
function renderLegacy(value) {
  const source = String(value || '');
  if (!/<\/?[a-z][^>]*>/i.test(source)) return escape(source).replace(/\n/g, '<br>');
  const allowed = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'sup', 'sub', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'ul', 'ol', 'li', 'hr', 'blockquote', 'span', 'code', 'pre', 'img']);
  return source.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/(<[^>]*>)/g).map(token => {
    if (!token.startsWith('<')) return token.replace(/</g, '&lt;');
    const m = token.match(/^<(\/?)([a-z0-9]+)\b[^>]*>$/i);
    if (!m || !allowed.has(m[2].toLowerCase())) return '';
    const tag = m[2].toLowerCase();
    let attrs = '';
    const attr = name => token.match(new RegExp(`(?:\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find(v => v !== undefined);
    if (!m[1] && tag === 'img') {
      if (!safeUrl(attr('src'))) return '';
      return `<img src="${escape(attr('src'))}" alt="${escape(attr('alt') || '')}" loading="lazy">`;
    }
    if (!m[1]) {
      if (tag === 'ol' && positive(Number(attr('start')))) attrs += ` start="${Number(attr('start'))}"`;
      if (tag === 'table' && TABLE_VARIANTS.includes(attr('data-variant'))) attrs += ` data-variant="${attr('data-variant')}"`;
      for (const marker of ['data-blank', 'data-insertion-marker']) if (tag === 'span' && positive(Number(attr(marker)))) attrs += ` ${marker}="${Number(attr(marker))}"`;
      const alignment = attr('style')?.match(/(?:^|;)\s*text-align\s*:\s*(left|center|right|justify)\s*(?:;|$)/i)?.[1]?.toLowerCase();
      if (alignment) attrs += ` style="text-align:${alignment}"`;
    }
    if (!m[1] && ['td', 'th'].includes(tag)) for (const name of ['rowspan', 'colspan']) {
      const a = token.match(new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)`, 'i'));
      if (a && positive(Number(a[1]))) attrs += ` ${name}="${Number(a[1])}"`;
    }
    return `<${m[1]}${tag}${attrs}>`;
  }).join('');
}
