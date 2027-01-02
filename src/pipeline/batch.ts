import type { Paragraph, TranslationItem } from '@/domain/translation';

/** The character budget of one batch (TR-107). */
export const BATCH_BUDGET = 1200;

/** The character budget of the context before a batch (TR-57). */
export const CONTEXT_BUDGET = 400;

/** One batch to translate and the context before it (TR-107, TR-57). */
export interface TranslationBatch {
  /** The translation items to translate, in document order. */
  readonly items: TranslationItem[];
  /** The preceding paragraphs within the context budget, in document order. */
  readonly context: Paragraph[];
}

/**
 * Returns the paragraphs before `endIndex` in the section of the item at
 * `endIndex` whose total length stays within `budget`, nearest first, in
 * document order. It stops at the first paragraph that does not fit or belongs
 * to another section, so context never crosses a section boundary (TR-57).
 */
export function contextBefore(
  items: readonly TranslationItem[],
  endIndex: number,
  budget = CONTEXT_BUDGET,
): Paragraph[] {
  const stop = Math.max(0, Math.min(endIndex, items.length));
  const first = items[stop] ?? items[stop - 1];
  if (first === undefined || first.section === 'title') {
    return [];
  }
  let from = stop;
  let total = 0;
  while (from > 0) {
    const previous = items[from - 1];
    if (previous === undefined || previous.section !== first.section) {
      break;
    }
    const length = previous.text.trim().length;
    if (total + length > budget) {
      break;
    }
    total += length;
    from -= 1;
  }
  // The section check guarantees every item in the slice is a paragraph (TR-57).
  return items.slice(from, stop) as Paragraph[];
}

/**
 * Splits the ordered translation stream into batches of whole items. The
 * stream may start with the episode title, then carries preface, body and
 * afterword paragraphs in document order. Every item's length counts toward
 * the batch budget, and the item that reaches or crosses it is included, so a
 * batch is at most one item over (TR-107). Each batch carries the section-scoped
 * context before it (TR-57); a batch starting with the title has no context.
 * @throws {RangeError} when a budget is not a positive integer.
 */
export function splitBatches(
  items: TranslationItem[],
  batchBudget = BATCH_BUDGET,
  contextBudget = CONTEXT_BUDGET,
): TranslationBatch[] {
  if (!Number.isInteger(batchBudget) || batchBudget < 1) {
    throw new RangeError('batch budget must be a positive integer');
  }
  if (!Number.isInteger(contextBudget) || contextBudget < 1) {
    throw new RangeError('context budget must be a positive integer');
  }
  const batches: TranslationBatch[] = [];
  let start = 0;
  let total = 0;
  for (const [index, item] of items.entries()) {
    if (index > start && total >= batchBudget) {
      batches.push({
        items: items.slice(start, index),
        context: contextBefore(items, start, contextBudget),
      });
      start = index;
      total = 0;
    }
    total += item.text.trim().length;
  }
  if (start < items.length) {
    batches.push({
      items: items.slice(start),
      context: contextBefore(items, start, contextBudget),
    });
  }
  return batches;
}
