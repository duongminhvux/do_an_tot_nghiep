import { Extension, Mark, Node, mergeAttributes, getSchema } from '@tiptap/react';
import { Table } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import { TableRow } from '@tiptap/extension-table-row';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import type { Schema } from '@tiptap/pm/model';

export const ToeicTable = Table.extend({
  addAttributes() {
    return {...this.parent?.(), variant: {
      default: 'bordered',
      parseHTML: el => el.getAttribute('data-variant') || 'bordered',
      renderHTML: attrs => ({'data-variant': attrs.variant}),
    }};
  },
});
export const ToeicAlignment = Extension.create({
  name: 'toeicAlignment',
  addGlobalAttributes() {
    return [{types: ['paragraph', 'heading', 'tableCell', 'tableHeader'], attributes: {textAlign: {
      default: null,
      parseHTML: el => ['left', 'center', 'right', 'justify'].includes(el.style.textAlign) ? el.style.textAlign : null,
      renderHTML: attrs => attrs.textAlign ? {style: `text-align: ${attrs.textAlign}`} : {},
    }}}];
  },
});
const marker = (name: 'blank' | 'insertionMarker', attr: string) => Node.create({
  name, group: 'inline', inline: true, atom: true,
  addAttributes() { return {number: {default: 1, parseHTML: el => Number(el.getAttribute(attr))}}; },
  parseHTML() { return [{tag: `span[${attr}]`}]; },
  renderHTML({node}) { return ['span', {[attr]: node.attrs.number}, name === 'blank' ? `_____ [${node.attrs.number}] _____` : `[${node.attrs.number}]`]; },
});
const scriptMark = (name: string, tag: string) => Mark.create({
  name,
  parseHTML() { return [{tag}]; },
  renderHTML({HTMLAttributes}) { return [tag, mergeAttributes(HTMLAttributes), 0]; },
});
export const ToeicImage = Node.create({
  name: 'image', group: 'block', atom: true, draggable: true,
  addAttributes() { return {src: {default: null}, alt: {default: ''}, title: {default: null}}; },
  parseHTML() { return [{tag: 'img[src]'}]; },
  renderHTML({HTMLAttributes}) { return ['img', mergeAttributes(HTMLAttributes)]; },
});
export const toeicExtensions = () => [ToeicAlignment, ToeicImage, marker('blank', 'data-blank'), marker('insertionMarker', 'data-insertion-marker'), scriptMark('superscript', 'sup'), scriptMark('subscript', 'sub')];

export function createToeicEditorExtensions() {
  return [StarterKit.configure({heading: {levels: [1, 2, 3, 4, 5, 6]}, underline: false, link: false}),
    Underline, ...toeicExtensions(),
    ToeicTable.configure({resizable: true, HTMLAttributes: {class: 'tiptap-table'}}),
    TableRow, TableHeader, TableCell];
}
export const createToeicEditorSchema = (): Schema => getSchema(createToeicEditorExtensions());
