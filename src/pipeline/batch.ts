import type { Paragraph } from '@/domain/types';

/** The number of paragraphs sent as context before a batch. */
const CONTEXT_SIZE = 3;

/**
 * Splits the episode into batches of at most `size` paragraphs, in order.
 * @throws {RangeError} when `size` is not a positive integer.
 */
export function batchParagraphs(paragraphs: Paragraph[], size = 20): Paragraph[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError('batch size must be a positive integer');
  }
  const batches: Paragraph[][] = [];
  for (let start = 0; start < paragraphs.length; start += size) {
    batches.push(paragraphs.slice(start, start + size));
  }
  return batches;
}

/**
 * Returns the paragraphs before `batch`, at most 3 and none for the first
 * batch. The batch is located by its first paragraph ID; an empty or unknown
 * batch has no context. `paragraphs` is one episode in document order with
 * unique IDs, and `batch` is a contiguous slice of it.
 */
export function contextBefore(paragraphs: Paragraph[], batch: Paragraph[]): Paragraph[] {
  const first = batch[0];
  if (first === undefined) {
    return [];
  }
  const start = paragraphs.findIndex((paragraph) => paragraph.id === first.id);
  if (start < 0) {
    return [];
  }
  return paragraphs.slice(Math.max(0, start - CONTEXT_SIZE), start);
}
