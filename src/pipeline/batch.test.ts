import { expect, test } from 'vitest';
import type { ParagraphSection } from '@/domain/site';
import type { EpisodeTitle, Paragraph } from '@/domain/translation';
import { contextBefore, splitBatches } from './batch';

/** Builds one text paragraph. */
function text(id: string, content: string): Paragraph {
  return { id, section: 'body', text: content };
}

/** Builds one section paragraph. */
function sectionText(id: string, section: ParagraphSection, content: string): Paragraph {
  return { id, section, text: content };
}

/** Builds the episode title item. */
function title(content: string): EpisodeTitle {
  return { id: '202:title', section: 'title', text: content };
}

/** Builds `count` paragraphs of `length` characters each, with stable IDs. */
function paragraphs(count: number, length = 10): Paragraph[] {
  return Array.from({ length: count }, (_value, index) =>
    text(`202:body:${index}`, 'あ'.repeat(length)),
  );
}

const batchCases: Array<[string, Paragraph[], number | undefined, number[]]> = [
  ['NoParagraphs', [], 10, []],
  ['ExactBudget', paragraphs(3), 30, [3]],
  ['CrossingParagraph', paragraphs(5), 25, [3, 2]],
  ['OverBudgetParagraphFirst', paragraphs(1, 50), 20, [1]],
  [
    'OverBudgetParagraphAfterShort',
    [text('202:body:0', 'あ'.repeat(5)), text('202:body:1', 'あ'.repeat(50))],
    20,
    [2],
  ],
  [
    'EmptyParagraphs',
    [text('202:body:0', ''), text('202:body:1', ''), text('202:body:2', '')],
    10,
    [3],
  ],
  ['DefaultBudget', paragraphs(121), undefined, [120, 1]],
];

// FR-TRANS-01, TR-13: a unit takes whole paragraphs while its total is below the
// budget, the crossing paragraph included, so it is at most one paragraph over.
test.each(batchCases)(
  'TestSplitBatches_%s_Batched_SplitsInOrder',
  (_case, episode, budget, expected) => {
    const batches = budget === undefined ? splitBatches(episode) : splitBatches(episode, budget);
    expect(batches.map((batch) => batch.items.length)).toEqual(expected);
    expect(batches.flatMap((batch) => batch.items)).toEqual(episode);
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
test.each(invalidBudgets)('TestSplitBatches_%sBatchBudget_Batched_Throws', (_case, budget) => {
  expect(() => splitBatches(paragraphs(1), budget)).toThrow(RangeError);
});

// TR-57: the context budget is validated the same way.
test('TestSplitBatches_InvalidContextBudget_Batched_Throws', () => {
  expect(() => splitBatches(paragraphs(1), 10, 0)).toThrow(RangeError);
});

// TR-11, TR-13, FR-TRANS-02: a divider is an ordinary paragraph and stays in its batch.
test('TestSplitBatches_Divider_Present_BatchedWithItsNeighbours', () => {
  const episode = [
    text('202:body:0', '前'),
    text('202:body:1', '＊＊＊'),
    text('202:body:2', '後'),
  ];
  expect(splitBatches(episode, 4).map((batch) => batch.items)).toEqual([
    [episode[0], episode[1]],
    [episode[2]],
  ]);
});

// TR-13, TR-58: a paragraph's length is its UTF-16 length, so an astral character counts as 2.
test('TestSplitBatches_AstralText_Counted_ByUTF16CodeUnits', () => {
  const source = [text('202:body:0', '𠮷'), text('202:body:1', '𠮷'), text('202:body:2', '𠮷')];
  expect(splitBatches(source, 4).map((batch) => batch.items.length)).toEqual([2, 1]);
});

// TR-57, TR-58: the context budget counts the same UTF-16 length.
test('TestContextBefore_AstralText_Counted_ByUTF16CodeUnits', () => {
  const source = [text('202:body:0', '𠮷'), text('202:body:1', '𠮷'), text('202:body:2', '𠮷')];
  expect(contextBefore(source, 3, 4).map((paragraph) => paragraph.id)).toEqual([
    '202:body:1',
    '202:body:2',
  ]);
});

// TR-57: a batch's context is the paragraphs before its first paragraph within
// the budget, and the first batch has none.
test('TestSplitBatches_SecondBatch_Context_HasPrecedingIDs', () => {
  const source = paragraphs(7, 100);
  const batches = splitBatches(source, 250, 250);
  expect(batches.map((batch) => batch.items.length)).toEqual([3, 3, 1]);
  expect(batches[0]?.context).toEqual([]);
  expect(batches[1]?.context.map((paragraph) => paragraph.id)).toEqual([
    '202:body:1',
    '202:body:2',
  ]);
});

const contextCases: Array<[string, number, number | undefined, string[]]> = [
  ['FirstParagraph', 0, undefined, []],
  ['ExactBudget', 5, 400, ['202:body:1', '202:body:2', '202:body:3', '202:body:4']],
  ['UnderBudget', 5, 399, ['202:body:2', '202:body:3', '202:body:4']],
  ['DefaultBudget', 5, undefined, ['202:body:1', '202:body:2', '202:body:3', '202:body:4']],
  ['EndOfList', 10, undefined, ['202:body:6', '202:body:7', '202:body:8', '202:body:9']],
];

// TR-57: the preceding whole paragraphs within the budget, in document order.
test.each(contextCases)(
  'TestContextBefore_%s_Selected_PrecedingIDs',
  (_case, endIndex, budget, expected) => {
    const source = paragraphs(10, 100);
    const selected =
      budget === undefined
        ? contextBefore(source, endIndex)
        : contextBefore(source, endIndex, budget);
    expect(selected.map((paragraph) => paragraph.id)).toEqual(expected);
  },
);

// TR-57: a paragraph that does not fit ends the selection; an older one is not taken instead.
test('TestContextBefore_ParagraphOverBudget_Selected_StopsBeforeIt', () => {
  const source = [
    text('202:body:0', 'あ'.repeat(10)),
    text('202:body:1', 'あ'.repeat(500)),
    text('202:body:2', 'あ'.repeat(10)),
    text('202:body:3', 'あ'.repeat(10)),
  ];
  expect(contextBefore(source, source.length).map((paragraph) => paragraph.id)).toEqual([
    '202:body:2',
    '202:body:3',
  ]);
});

// TR-13: the title length counts toward the batch budget under the crossing rule.
test('TestSplitBatches_TitleWithinBudget_Batched_CountsTitleLength', () => {
  const items = [
    title('題'.repeat(10)),
    sectionText('202:body:0', 'body', 'あ'.repeat(10)),
    sectionText('202:body:1', 'body', 'い'.repeat(10)),
  ];
  const batches = splitBatches(items, 15);
  expect(batches.map((batch) => batch.items.map((item) => item.id))).toEqual([
    ['202:title', '202:body:0'],
    ['202:body:1'],
  ]);
});

// TR-13, TR-92: an episode with no paragraphs requests one title-only batch with no context.
test('TestSplitBatches_TitleOnly_Requested_SingleTitleBatch', () => {
  const batches = splitBatches([title('第一話')]);
  expect(batches).toEqual([{ items: [title('第一話')], context: [] }]);
});

// TR-13, TR-57: the title stays out of later batches and context, which starts with the section paragraphs.
test('TestSplitBatches_TitleWithParagraphs_Requested_NoTitleInLaterBatchOrContext', () => {
  const items = [
    title('題'.repeat(10)),
    sectionText('202:body:0', 'body', 'あ'.repeat(10)),
    sectionText('202:body:1', 'body', 'い'.repeat(10)),
  ];
  const batches = splitBatches(items, 15);
  expect(batches[0]?.items.map((item) => item.id)).toEqual(['202:title', '202:body:0']);
  expect(batches[0]?.context).toEqual([]);
  expect(batches[1]?.items.map((item) => item.id)).toEqual(['202:body:1']);
  expect(batches[1]?.context.map((paragraph) => paragraph.id)).toEqual(['202:body:0']);
});

// TR-13: a batch may cross preface, body and afterword section boundaries in episode order.
test('TestSplitBatches_CrossingSections_Batched_KeepsSectionOrder', () => {
  const items = [
    sectionText('202:preface:0', 'preface', '前'),
    sectionText('202:body:0', 'body', '本'),
    sectionText('202:afterword:0', 'afterword', '後'),
  ];
  const batches = splitBatches(items, 100);
  expect(batches).toHaveLength(1);
  expect(batches[0]?.items.map((item) => item.section)).toEqual(['preface', 'body', 'afterword']);
});

// TR-57: context stops at a section boundary and stays within the batch's first section.
test('TestSplitBatches_SectionBoundary_Context_StopsAtBoundary', () => {
  const items = [
    sectionText('202:preface:0', 'preface', '前'),
    sectionText('202:body:0', 'body', '本'),
    sectionText('202:afterword:0', 'afterword', '後'),
  ];
  const batches = splitBatches(items, 1);
  expect(batches.map((batch) => batch.items.map((item) => item.id))).toEqual([
    ['202:preface:0'],
    ['202:body:0'],
    ['202:afterword:0'],
  ]);
  expect(batches.every((batch) => batch.context.length === 0)).toBe(true);
});

// TR-57: context before a body batch takes only preceding paragraphs in that body section.
test('TestContextBefore_MixedSections_Selected_StaysInFirstSection', () => {
  const source = [
    sectionText('202:preface:0', 'preface', '前'.repeat(10)),
    sectionText('202:body:0', 'body', '本'.repeat(10)),
    sectionText('202:body:1', 'body', '二'.repeat(10)),
  ];
  expect(contextBefore(source, 2, 400).map((paragraph) => paragraph.id)).toEqual(['202:body:0']);
  expect(contextBefore(source, 3, 400).map((paragraph) => paragraph.id)).toEqual([
    '202:body:0',
    '202:body:1',
  ]);
});

// FR-TRANS-11, TR-13, TR-57, TR-58, TR-93, TR-94: outer-trimmed prompt text counts toward batch and context lengths.
test('TestSplitBatches_LeadingIndentation_NotCounted_TowardBudget', () => {
  const items = [text('202:body:0', '  abc'), text('202:body:1', 'x')];
  expect(splitBatches(items, 4).map((batch) => batch.items.length)).toEqual([2]);
  expect(contextBefore(items, 1, 3).map((paragraph) => paragraph.id)).toEqual(['202:body:0']);
  expect(contextBefore(items, 1, 2)).toEqual([]);
});
