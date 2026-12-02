import { renderRichText } from '../../shared-types/src/toeic-document.mjs';

/** Static and SSR safe; the same renderer is used in admin previews and attempts. */
export function ToeicRichText({ content, className = '' }: {content?: string; className?: string}) {
  if (!content) return null;
  return <div className={`toeic-rich-text min-w-0 max-w-full overflow-x-auto ${className}`} dangerouslySetInnerHTML={{__html: renderRichText(content)}} />;
}
