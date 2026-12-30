import type { ProviderReply, TranslatedItem } from '@/domain/provider';
import { isBlankText } from '@/domain/text';
import type { TranslationItem } from '@/domain/translation';

/** The result of checking a provider reply against the requested items. */
export interface ValidatedReply {
  /** The accepted translations, in request order. */
  readonly translations: TranslatedItem[];
  /** The requested IDs without an accepted translation. */
  readonly missingIds: string[];
}

/**
 * Keeps the entries of the requested items, in request order, and reports the
 * missing IDs. An unknown ID is dropped, a repeated ID keeps its first entry,
 * and a blank text is missing unless the source is blank; an accepted
 * translation of a blank source has empty text whatever was returned
 * (FR-TRANS-05, TR-16).
 */
export function validateReply(
  requestedItems: TranslationItem[],
  reply: ProviderReply,
): ValidatedReply {
  const byId = new Map<string, TranslatedItem>();
  for (const translation of reply.translations) {
    if (!byId.has(translation.id)) {
      byId.set(translation.id, translation);
    }
  }
  const translations: TranslatedItem[] = [];
  const missingIds: string[] = [];
  for (const item of requestedItems) {
    const translation = byId.get(item.id);
    const blankSource = isBlankText(item.text);
    if (translation === undefined || (isBlankText(translation.text) && !blankSource)) {
      missingIds.push(item.id);
    } else {
      translations.push(blankSource ? { id: item.id, text: '' } : translation);
    }
  }
  return { translations, missingIds };
}
