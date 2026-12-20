import { expect, test } from 'vitest';
import type { Paragraph } from '@/domain/translation';
import { batchUnits, paragraphLength, precedingWithin } from './batch';
import { renderParagraph } from './prompt';

/** Builds one text paragraph. */
function text(id: string, content: string): Paragraph {
  return { id, parts: [{ kind: 'text', text: content }] };
}

/** Builds `count` paragraphs of `length` characters each, with stable IDs. */
function paragraphs(count: number, length = 10): Paragraph[] {
  return Array.from({ length: count }, (_value, index) =>
    text(`202:${index}`, 'あ'.repeat(length)),
  );
}

const batchCases: Array<[string, Paragraph[], number | undefined, number[]]> = [
  ['NoParagraphs', [], 10, []],
  ['ExactBudget', paragraphs(3), 30, [3]],
  ['CrossingParagraph', paragraphs(5), 25, [3, 2]],
  ['OverBudgetParagraphFirst', paragraphs(1, 50), 20, [1]],
  [
    'OverBudgetParagraphAfterShort',
    [text('202:0', 'あ'.repeat(5)), text('202:1', 'あ'.repeat(50))],
    20,
    [2],
  ],
  ['EmptyParagraphs', [text('202:0', ''), text('202:1', ''), text('202:2', '')], 10, [3]],
  ['DefaultBudget', paragraphs(121), undefined, [120, 1]],
];

// TR-13: a unit takes whole paragraphs while its total is below the budget, the
// crossing paragraph included, so it is at most one paragraph over.
test.each(batchCases)(
  'TestBatchUnits_%s_Batched_SplitsInOrder',
  (_case, episode, budget, expected) => {
    const units = budget === undefined ? batchUnits(episode) : batchUnits(episode, budget);
    expect(units.map((unit) => unit.paragraphs.length)).toEqual(expected);
    expect(units.flatMap((unit) => unit.paragraphs)).toEqual(episode);
  },
);

const invalidBudgets: Array<[string, number]> = [
  ['Zero', 0],
  ['Negative', -1],
  ['Fractional', 1.5],
  ['NotANumber', Number.NaN],
  ['Infinite', Number.POSITIVE_INFINITY],
];

// TR-13: a budget that is not a positive integer is a programming error.
test.each(invalidBudgets)('TestBatchUnits_%sBatchBudget_Batched_Throws', (_case, budget) => {
  expect(() => batchUnits(paragraphs(1), budget)).toThrow(RangeError);
});

// TR-13: the context budget is validated the same way.
test('TestBatchUnits_InvalidContextBudget_Batched_Throws', () => {
  expect(() => batchUnits(paragraphs(1), 10, 0)).toThrow(RangeError);
});

// TR-11, TR-13: a divider is an ordinary paragraph and stays in its unit.
test('TestBatchUnits_Divider_Present_BatchedWithItsNeighbours', () => {
  const episode = [text('202:0', '前'), text('202:1', '＊＊＊'), text('202:2', '後')];
  expect(batchUnits(episode, 4).map((unit) => unit.paragraphs)).toEqual([
    [episode[0], episode[1]],
    [episode[2]],
  ]);
});

// TR-13: a unit's context is the paragraphs before its first paragraph within
// the budget, and the first unit has none.
test('TestBatchUnits_SecondUnit_Context_HasPrecedingIDs', () => {
  const source = paragraphs(7, 100);
  const units = batchUnits(source, 250, 250);
  expect(units.map((unit) => unit.paragraphs.length)).toEqual([3, 3, 1]);
  expect(units[0]?.context).toEqual([]);
  expect(units[1]?.context.map((paragraph) => paragraph.id)).toEqual(['202:1', '202:2']);
});

const contextCases: Array<[string, number, number | undefined, string[]]> = [
  ['FirstParagraph', 0, undefined, []],
  ['ExactBudget', 5, 400, ['202:1', '202:2', '202:3', '202:4']],
  ['UnderBudget', 5, 399, ['202:2', '202:3', '202:4']],
  ['DefaultBudget', 5, undefined, ['202:1', '202:2', '202:3', '202:4']],
  ['EndOfList', 10, undefined, ['202:6', '202:7', '202:8', '202:9']],
];

// TR-13: the preceding whole paragraphs within the budget, in document order.
test.each(contextCases)(
  'TestPrecedingWithin_%s_Selected_PrecedingIDs',
  (_case, end, budget, expected) => {
    const source = paragraphs(10, 100);
    const selected =
      budget === undefined ? precedingWithin(source, end) : precedingWithin(source, end, budget);
    expect(selected.map((paragraph) => paragraph.id)).toEqual(expected);
  },
);

// TR-13: a paragraph that does not fit ends the selection; an older one is not taken instead.
test('TestPrecedingWithin_ParagraphOverBudget_Selected_StopsBeforeIt', () => {
  const source = [
    text('202:0', 'あ'.repeat(10)),
    text('202:1', 'あ'.repeat(500)),
    text('202:2', 'あ'.repeat(10)),
    text('202:3', 'あ'.repeat(10)),
  ];
  expect(precedingWithin(source, source.length).map((paragraph) => paragraph.id)).toEqual([
    '202:2',
    '202:3',
  ]);
});

const measureCases: Array<[string, Paragraph]> = [
  ['Empty', { id: '900:0', parts: [] }],
  ['Text', text('900:1', 'こんにちは')],
  ['Ruby', { id: '900:2', parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }] }],
  [
    'Mixed',
    {
      id: '900:3',
      parts: [
        { kind: 'text', text: '前' },
        { kind: 'ruby', base: '強敵', reading: 'とも' },
        { kind: 'text', text: '後' },
      ],
    },
  ],
  // A surrogate pair: 2 UTF-16 code units, 1 code point.
  ['Astral', text('900:4', '𠮷')],
];

// TR-13: the measure is the length of the text the prompt sends.
test.each(measureCases)(
  'TestParagraphLength_%s_Measured_MatchesPromptRendering',
  (_case, paragraph) => {
    expect(paragraphLength(paragraph)).toBe(renderParagraph(paragraph).length);
  },
);
