import type { RawEpisode, RawParagraph, SourcePart } from '@/domain/site';
import type { Episode, Paragraph } from '@/domain/translation';
import { sourceFingerprint } from './source-fingerprint';

const LEADING_LINE_BREAKS = /^[\r\n\u2028\u2029]+/;

/** Whether a UTF-16 code unit is preserved paragraph-leading horizontal whitespace (TR-93). */
function isLeadingHorizontal(code: number): boolean {
  return code === 0x20 || code === 0x3000 || code === 0x09;
}

/** Returns the preserved leading horizontal prefix of a shaped paragraph (TR-93). */
export function leadingPrefixOf(text: string): string {
  let end = 0;
  while (end < text.length && isLeadingHorizontal(text.charCodeAt(end))) {
    end += 1;
  }
  return end === 0 ? '' : text.slice(0, end);
}

/** Renders one raw part: text as is; ruby with trimmed base and reading, or its base when blank. */
function shapeRawPart(part: SourcePart): string {
  if (part.kind === 'text') {
    return part.text;
  }
  const base = part.base.trim();
  const reading = part.reading.trim();
  return reading === '' ? base : `${base}（${reading}）`;
}

/** Renders one raw title's parts into its fully trimmed title text (FR-TRANS-03, FR-TRANS-15, FR-TRANS-16, TR-11, TR-12). */
function renderTitleParts(parts: readonly SourcePart[]): string {
  return parts.map(shapeRawPart).join('').trim();
}

/** Renders one raw paragraph's parts into its shaped source text (TR-09, TR-93). */
function renderParagraphParts(parts: readonly SourcePart[]): string {
  const joined = parts.map(shapeRawPart).join('').replace(LEADING_LINE_BREAKS, '');
  const content = joined.trim();
  return content === '' ? '' : `${leadingPrefixOf(joined)}${content}`;
}

/** Shapes one raw paragraph into its rendered source item (TR-09, TR-93). */
function shapeParagraph(paragraph: RawParagraph): Paragraph {
  return {
    id: paragraph.id,
    section: paragraph.section,
    text: renderParagraphParts(paragraph.parts),
  };
}

/**
 * Shapes a raw episode's titles and section paragraphs into rendered source text
 * before the session reads it (FR-TRANS-03, FR-TRANS-15, FR-TRANS-16, FR-TRANS-11, TR-05, TR-09, TR-11,
 * TR-12, TR-93).
 */
export function shapeEpisode(raw: RawEpisode): Episode {
  return {
    site: raw.site,
    workId: raw.workId,
    episodeId: raw.episodeId,
    workTitle: renderTitleParts(raw.workTitle),
    episodeTitle: {
      id: raw.episodeTitle.id,
      section: 'title',
      text: renderTitleParts(raw.episodeTitle.parts),
    },
    preface: raw.preface.map(shapeParagraph),
    body: raw.body.map(shapeParagraph),
    afterword: raw.afterword.map(shapeParagraph),
    sourceFingerprint: sourceFingerprint(raw),
  };
}
