import type { RawEpisode, RawParagraph, SourcePart } from '@/domain/site';
import type { Episode, Paragraph } from '@/domain/translation';
import { sourceFingerprint } from './source-fingerprint';

/** Renders one raw part: text as is; ruby with trimmed base and reading, or its base when blank. */
function shapeRawPart(part: SourcePart): string {
  if (part.kind === 'text') {
    return part.text;
  }
  const base = part.base.trim();
  const reading = part.reading.trim();
  return reading === '' ? base : `${base}（${reading}）`;
}

/** Renders one raw text's parts into its trimmed source text (FR-TRANS-03, TR-11, TR-12). */
function renderRawParts(parts: readonly SourcePart[]): string {
  return parts.map(shapeRawPart).join('').trim();
}

/** Shapes one raw paragraph into its rendered source item (TR-09, TR-11). */
function shapeParagraph(paragraph: RawParagraph): Paragraph {
  return {
    id: paragraph.id,
    section: paragraph.section,
    text: renderRawParts(paragraph.parts),
  };
}

/**
 * Shapes a raw episode's titles and section paragraphs into rendered source text
 * before the session reads it (FR-TRANS-03, TR-05, TR-09, TR-11, TR-12).
 */
export function shapeEpisode(raw: RawEpisode): Episode {
  return {
    site: raw.site,
    workId: raw.workId,
    episodeId: raw.episodeId,
    workTitle: renderRawParts(raw.workTitle),
    episodeTitle: {
      id: raw.episodeTitle.id,
      section: 'title',
      text: renderRawParts(raw.episodeTitle.parts),
    },
    preface: raw.preface.map(shapeParagraph),
    body: raw.body.map(shapeParagraph),
    afterword: raw.afterword.map(shapeParagraph),
    sourceFingerprint: sourceFingerprint(raw),
  };
}
