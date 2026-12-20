import type { Paragraph } from '@/domain/translation';

/** Renders one paragraph as the prompt sends it, with a ruby part as `base（reading）` (TR-12). */
export function renderParagraph(paragraph: Paragraph): string {
  return paragraph.parts
    .map((part) => (part.kind === 'ruby' ? `${part.base}（${part.reading}）` : part.text))
    .join('');
}

/** The length of one paragraph as the prompt sends it (TR-13). */
export function paragraphLength(paragraph: Paragraph): number {
  let length = 0;
  for (const part of paragraph.parts) {
    length += part.kind === 'ruby' ? part.base.length + part.reading.length + 2 : part.text.length;
  }
  return length;
}
