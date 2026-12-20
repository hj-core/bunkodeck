import type { Paragraph } from '@/domain/translation';

/** The character budget of one batch (TR-13). */
export const BATCH_BUDGET = 1200;

/** The character budget of the context before a batch (TR-13). */
export const CONTEXT_BUDGET = 400;

/** One batch to translate and the context before it (TR-13). */
export interface TranslationUnit {
  /** The paragraphs to translate, in document order. */
  paragraphs: Paragraph[];
  /** The preceding paragraphs within the context budget, in document order. */
  context: Paragraph[];
}

/**
 * The length of one paragraph as the prompt sends it: the text of each part,
 * with a ruby part as `base（reading）` (TR-13).
 */
export function paragraphLength(paragraph: Paragraph): number {
  let length = 0;
  for (const part of paragraph.parts) {
    length += part.kind === 'ruby' ? part.base.length + part.reading.length + 2 : part.text.length;
  }
  return length;
}

/**
 * Returns the paragraphs before `end` whose total length stays within `budget`,
 * nearest first, in document order. It stops at the first paragraph that does
 * not fit, so an older paragraph is never taken instead (TR-13).
 */
export function precedingWithin(
  paragraphs: Paragraph[],
  end: number,
  budget = CONTEXT_BUDGET,
): Paragraph[] {
  const stop = Math.max(0, Math.min(end, paragraphs.length));
  let from = stop;
  let total = 0;
  while (from > 0) {
    const previous = paragraphs[from - 1];
    if (previous === undefined) {
      break;
    }
    const length = paragraphLength(previous);
    if (total + length > budget) {
      break;
    }
    total += length;
    from -= 1;
  }
  return paragraphs.slice(from, stop);
}

/**
 * Splits the episode into units of whole paragraphs, in order. A unit takes
 * paragraphs while its total length is below the batch budget, and the
 * paragraph that reaches or crosses it is included, so a unit is at most one
 * paragraph over (TR-13). Each unit carries the context before it, selected by
 * `precedingWithin`; the first unit has none, since nothing precedes it.
 * @throws {RangeError} when a budget is not a positive integer.
 */
export function batchUnits(
  paragraphs: Paragraph[],
  batchBudget = BATCH_BUDGET,
  contextBudget = CONTEXT_BUDGET,
): TranslationUnit[] {
  if (!Number.isInteger(batchBudget) || batchBudget < 1) {
    throw new RangeError('batch budget must be a positive integer');
  }
  if (!Number.isInteger(contextBudget) || contextBudget < 1) {
    throw new RangeError('context budget must be a positive integer');
  }
  const units: TranslationUnit[] = [];
  let start = 0;
  let total = 0;
  for (const [index, paragraph] of paragraphs.entries()) {
    if (index > start && total >= batchBudget) {
      units.push({
        paragraphs: paragraphs.slice(start, index),
        context: precedingWithin(paragraphs, start, contextBudget),
      });
      start = index;
      total = 0;
    }
    total += paragraphLength(paragraph);
  }
  if (start < paragraphs.length) {
    units.push({
      paragraphs: paragraphs.slice(start),
      context: precedingWithin(paragraphs, start, contextBudget),
    });
  }
  return units;
}
