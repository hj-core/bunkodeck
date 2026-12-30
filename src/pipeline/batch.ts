import type { Paragraph, TranslationItem } from '@/domain/translation';

/** The character budget of one batch (TR-13). */
export const BATCH_BUDGET = 1200;

/** The character budget of the context before a batch (TR-57). */
export const CONTEXT_BUDGET = 400;

/** One batch to translate and the context before it (TR-13, TR-57). */
export interface TranslationBatch {
  /** The translation items to translate, in document order. */
  readonly items: TranslationItem[];
  /** The preceding paragraphs within the context budget, in document order. */
  readonly context: Paragraph[];
}

/**
 * Returns the paragraphs before `endIndex` whose total length stays within
 * `budget`, nearest first, in document order. It stops at the first paragraph
 * that does not fit, so an older paragraph is never taken instead (TR-57).
 */
export function contextBefore(
  paragraphs: Paragraph[],
  endIndex: number,
  budget = CONTEXT_BUDGET,
): Paragraph[] {
  const stop = Math.max(0, Math.min(endIndex, paragraphs.length));
  let from = stop;
  let total = 0;
  while (from > 0) {
    const previous = paragraphs[from - 1];
    if (previous === undefined) {
      break;
    }
    const length = previous.text.length;
    if (total + length > budget) {
      break;
    }
    total += length;
    from -= 1;
  }
  return paragraphs.slice(from, stop);
}

/**
 * Splits the episode into batches of whole paragraphs, in order. A batch takes
 * paragraphs while its total length is below the batch budget, and the
 * paragraph that reaches or crosses it is included, so a batch is at most one
 * paragraph over (TR-13). Each batch carries the context before it (TR-57),
 * selected by `contextBefore`; the first batch has none, since nothing precedes it.
 * @throws {RangeError} when a budget is not a positive integer.
 */
export function splitBatches(
  paragraphs: Paragraph[],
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
  for (const [index, paragraph] of paragraphs.entries()) {
    if (index > start && total >= batchBudget) {
      batches.push({
        items: paragraphs.slice(start, index),
        context: contextBefore(paragraphs, start, contextBudget),
      });
      start = index;
      total = 0;
    }
    total += paragraph.text.length;
  }
  if (start < paragraphs.length) {
    batches.push({
      items: paragraphs.slice(start),
      context: contextBefore(paragraphs, start, contextBudget),
    });
  }
  return batches;
}
