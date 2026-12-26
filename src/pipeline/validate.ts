import type { ProviderReply, TranslatedParagraph } from '@/domain/provider';
import { isBlankText } from '@/domain/text';
import type { Paragraph } from '@/domain/translation';

/** The result of checking a provider reply against the requested paragraphs. */
export interface ValidatedReply {
  /** The accepted translations, in request order. */
  readonly translations: TranslatedParagraph[];
  /** The requested IDs without an accepted translation. */
  readonly missingIds: string[];
}

/**
 * Keeps the entries of the requested paragraphs, in request order, and
 * reports the missing IDs. An unknown ID is dropped, a repeated ID keeps its
 * first entry, and a blank text is missing unless the source is blank; an
 * accepted translation of a blank source has empty text whatever was returned
 * (FR-TRANS-05, TR-16).
 */
export function validateReply(
  requestedParagraphs: Paragraph[],
  reply: ProviderReply,
): ValidatedReply {
  const byId = new Map<string, TranslatedParagraph>();
  for (const translation of reply.translations) {
    if (!byId.has(translation.id)) {
      byId.set(translation.id, translation);
    }
  }
  const translations: TranslatedParagraph[] = [];
  const missingIds: string[] = [];
  for (const paragraph of requestedParagraphs) {
    const translation = byId.get(paragraph.id);
    const blankSource = isBlankText(paragraph.text);
    if (translation === undefined || (isBlankText(translation.text) && !blankSource)) {
      missingIds.push(paragraph.id);
    } else {
      translations.push(blankSource ? { id: paragraph.id, text: '' } : translation);
    }
  }
  return { translations, missingIds };
}
