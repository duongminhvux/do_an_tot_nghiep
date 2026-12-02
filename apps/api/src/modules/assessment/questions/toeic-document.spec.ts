import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createToeicEditorSchema } from '../../../../../admin-web/components/assessment/toeic-extensions';
import { documentToTiptap, richTextPlainText, validateTiptap, renderRichText } from '@repo/shared-types/toeic-document';

const fixtures = JSON.parse(readFileSync(new URL('../../../../../../tests/toeic-document.fixtures.json', import.meta.url), 'utf8'));
const schema = createToeicEditorSchema();

describe('AI document → converter → actual Tiptap schema → serialization → static preview', () => {
  for (const fixture of fixtures) it(fixture.name, () => {
    const input = documentToTiptap(fixture.document);
    const editorDoc = schema.nodeFromJSON(input);
    editorDoc.check();
    const serialized = JSON.stringify(editorDoc.toJSON());
    const reloaded = schema.nodeFromJSON(JSON.parse(serialized));
    reloaded.check();
    validateTiptap(reloaded.toJSON());
    expect(richTextPlainText(reloaded.toJSON())).toEqual(richTextPlainText(input));
    expect(renderRichText(reloaded.toJSON())).toEqual(renderRichText(input));
  });
});
