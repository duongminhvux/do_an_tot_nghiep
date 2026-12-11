import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {documentToTiptap, validateDocument, validateTiptap, renderRichText, richTextPlainText} from '../packages/shared-types/src/toeic-document.mjs';
const fixtures = JSON.parse(readFileSync(new URL('./toeic-document.fixtures.json', import.meta.url)));

for (const {name, document} of fixtures) test(`${name}: conversion, serialization and static rendering preserve content`, () => {
  const doc = documentToTiptap(document);
  assert.deepEqual(validateTiptap(JSON.parse(JSON.stringify(doc))), doc);
  const html = renderRichText(JSON.stringify(doc));
  assert.ok(html.length > 0);
  const texts = value => Array.isArray(value) ? value.flatMap(texts) : value && typeof value === 'object' ? [...(value.text ? [value.text] : []), ...Object.entries(value).filter(([k]) => k !== 'text').flatMap(([, v]) => texts(v))] : [];
  for (const text of texts(document)) assert.ok(richTextPlainText(doc).includes(text), text);
});
test('schedule preserves underlining and table variant', () => {
  const html = renderRichText(documentToTiptap(fixtures.find(f => f.name === 'schedule').document));
  assert.match(html, /data-variant="plain"/);
  assert.match(html, /<u>7:00 A.M.<\/u>/);
});
test('merged cells preserve spans and multiple paragraphs', () => {
  const html = renderRichText(documentToTiptap(fixtures.find(f => f.name === 'merged-cells').document));
  assert.match(html, /colspan="2"/); assert.match(html, /rowspan="2"/);
  assert.match(html, /<sub>Second line<\/sub>/);
});
test('blank and insertion numbers survive round trips exactly', () => {
  const doc = documentToTiptap(fixtures.find(f => f.name === 'part6-blanks').document);
  assert.deepEqual([...renderRichText(doc).matchAll(/data-blank="(\d+)"/g)].map(m => Number(m[1])), [131,132,133,134]);
});
test('invalid schema, arbitrary nodes, HTML attributes and malformed tables are rejected', () => {
  assert.throws(() => validateDocument({schemaVersion:2, documentType:'ARTICLE', blocks:[]}));
  assert.throws(() => documentToTiptap({schemaVersion:1,documentType:'ARTICLE',blocks:[{type:'html',runs:[]}]}));
  assert.throws(() => validateTiptap({type:'doc',content:[{type:'paragraph',attrs:{onclick:'bad()'}}]}));
  assert.throws(() => validateTiptap({type:'doc',content:[{type:'image',attrs:{src:'javascript:bad()'}}]}));
  assert.throws(() => documentToTiptap({schemaVersion:1,documentType:'INVOICE',blocks:[{type:'table',rows:[[{runs:[],colspan:2}],[{runs:[]}]]}]}));
  assert.throws(() => validateDocument({schemaVersion:1,documentType:'INVOICE',blocks:[{type:'table',rows:[[{}]]}]}), /content is missing/);
  assert.throws(() => renderRichText('{invalid json'));
});
test('source text is escaped and legacy HTML is rendered without executable attributes', () => {
  const doc = documentToTiptap({schemaVersion:1,documentType:'OTHER',blocks:[{type:'paragraph',runs:[{text:'<script>alert(1)</script>'}]}]});
  assert.match(renderRichText(doc), /&lt;script&gt;/);
  const html = renderRichText('<p onclick="bad()"><u>Legacy</u><img src=x onerror=bad()></p>');
  assert.equal(html, '<p><u>Legacy</u></p>');
  assert.equal(renderRichText('Plain\ntext'), 'Plain<br>text');
  assert.equal(renderRichText('<ol start="3"><li>Third</li></ol>'), '<ol start="3"><li>Third</li></ol>');
});
