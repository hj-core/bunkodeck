import { expect, test } from 'vitest';
import type { Paragraph } from '@/domain/types';
import { batchParagraphs, contextBefore } from './batch';

/** Builds `count` synthetic paragraphs with stable IDs. */
function paragraphs(count: number): Paragraph[] {
  return Array.from({ length: count }, (_value, index) => ({
    id: `202:${index}`,
    parts: [{ kind: 'text', text: `段落${index}` }],
  }));
}

const batchCases: Array<[string, number, number | undefined, number[]]> = [
  ['NoParagraphs', 0, 20, []],
  ['ExactBatch', 20, 20, [20]],
  ['Remainder', 21, 20, [20, 1]],
  ['TwoBatchesAndRemainder', 41, 20, [20, 20, 1]],
  ['SizeOne', 3, 1, [1, 1, 1]],
  ['DefaultSize', 21, undefined, [20, 1]],
];

// TR-13: a batch holds at most the given size, 20 by default, in order.
test.each(batchCases)(
  'TestBatchParagraphs_%s_Batched_SplitsInOrder',
  (_case, count, size, expected) => {
    const episode = paragraphs(count);
    const batches = size === undefined ? batchParagraphs(episode) : batchParagraphs(episode, size);
    expect(batches.map((batch) => batch.length)).toEqual(expected);
    expect(batches.flat()).toEqual(episode);
  },
);

const invalidSizes: Array<[string, number]> = [
  ['Zero', 0],
  ['Negative', -1],
  ['Fractional', 1.5],
  ['NotANumber', Number.NaN],
];

// TR-13: a size that is not a positive integer is a programming error.
test.each(invalidSizes)('TestBatchParagraphs_%sSize_Batched_Throws', (_case, size) => {
  expect(() => batchParagraphs(paragraphs(1), size)).toThrow(RangeError);
});

const episode: Paragraph[] = [
  { id: '202:0', parts: [{ kind: 'text', text: '前' }] },
  { id: '202:1', parts: [{ kind: 'text', text: '＊＊＊' }] },
  { id: '202:2', parts: [{ kind: 'text', text: '後' }] },
];

// TR-11, TR-13: a divider is an ordinary paragraph and stays in its batch.
test('TestBatchParagraphs_Divider_Present_BatchedWithItsNeighbours', () => {
  expect(batchParagraphs(episode, 2)).toEqual([[episode[0], episode[1]], [episode[2]]]);
});

const contextCases: Array<[string, number, string[]]> = [
  ['FirstBatch', 0, []],
  ['SecondBatch', 1, ['202:0', '202:1']],
  ['ThirdBatch', 2, ['202:1', '202:2', '202:3']],
  ['LastBatch', 4, ['202:5', '202:6', '202:7']],
];

// TR-13: a batch carries at most the 3 paragraphs before it, none for the first.
test.each(contextCases)('TestContextBefore_%s_Selected_PrecedingIDs', (_case, index, expected) => {
  const source = paragraphs(10);
  const batch = batchParagraphs(source, 2)[index] ?? [];
  expect(contextBefore(source, batch).map((paragraph) => paragraph.id)).toEqual(expected);
});

// TR-13: an empty or unknown batch has no context.
test('TestContextBefore_EmptyOrUnknownBatch_Selected_Empty', () => {
  const source = paragraphs(3);
  expect(contextBefore(source, [])).toEqual([]);
  expect(contextBefore(source, [{ id: '999:0', parts: [] }])).toEqual([]);
});
