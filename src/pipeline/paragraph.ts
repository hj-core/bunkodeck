import type { ParagraphPart, RawEpisode } from '@/domain/site';
import type { Episode } from '@/domain/translation';
import { sourceFingerprint } from './source-fingerprint';

/** Renders one raw part: text as is; ruby with trimmed base and reading, or its base when blank. */
function shapeRawPart(part: ParagraphPart): string {
  if (part.kind === 'text') {
    return part.text;
  }
  const base = part.base.trim();
  const reading = part.reading.trim();
  return reading === '' ? base : `${base}（${reading}）`;
}

/** Renders one raw paragraph's parts into its trimmed source text (FR-TRANS-03, TR-11, TR-12). */
function renderRawParts(parts: readonly ParagraphPart[]): string {
  return parts.map(shapeRawPart).join('').trim();
}

/**
 * Shapes a raw episode's paragraphs into rendered source text before the
 * session reads it (FR-TRANS-03, TR-05, TR-11, TR-12).
 */
export function shapeEpisode(raw: RawEpisode): Episode {
  return {
    site: raw.site,
    workId: raw.workId,
    episodeId: raw.episodeId,
    workTitle: raw.workTitle,
    episodeTitle: raw.episodeTitle,
    paragraphs: raw.paragraphs.map((paragraph) => ({
      id: paragraph.id,
      text: renderRawParts(paragraph.parts),
    })),
    sourceFingerprint: sourceFingerprint(raw),
  };
}
