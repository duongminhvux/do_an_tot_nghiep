export interface RichTextNode { type: string; attrs?: Record<string, any>; text?: string; marks?: {type: string}[]; content?: RichTextNode[] }
export const DOCUMENT_TYPES: string[];
export const PASSAGE_TYPES: string[];
export const TABLE_VARIANTS: string[];
export function validateDocument(value: unknown): any;
export function documentToTiptap(value: unknown): RichTextNode;
export function validateTiptap(value: unknown): RichTextNode;
export function parseRichText(value: unknown): RichTextNode | null;
export function richTextPlainText(value: unknown): string;
export function renderRichText(value: unknown): string;
