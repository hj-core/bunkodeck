import { expect, test } from 'vitest';
import type { RawEpisode, SourcePart } from '@/domain/site';
import { shapeEpisode } from './episode';
import { sourceFingerprint } from './source-fingerprint';

/** Builds a raw episode with one body paragraph of the given raw parts. */
function rawEpisode(parts: SourcePart[]): RawEpisode {
  return {
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
    workTitle: [{ kind: 'text', text: '作品名' }],
    episodeTitle: {
      id: '202:title',
      section: 'title',
      parts: [{ kind: 'text', text: '第一話' }],
    },
    preface: [],
    body: [{ id: '202:body:0', section: 'body', parts }],
    afterword: [],
  };
}

const shapingCases: Array<[string, SourcePart[], string]> = [
  ['PlainText', [{ kind: 'text', text: '文章' }], '文章'],
  ['OuterWhitespace', [{ kind: 'text', text: ' 文章 ' }], ' 文章'],
  ['LeadingAsciiSpace', [{ kind: 'text', text: '  文章' }], '  文章'],
  ['LeadingFullWidthSpace', [{ kind: 'text', text: '　文章' }], '　文章'],
  ['LeadingTab', [{ kind: 'text', text: '\t文章' }], '\t文章'],
  ['LeadingLineBreakThenSpaces', [{ kind: 'text', text: '\n　　text' }], '　　text'],
  ['LeadingNBSPTrimmed', [{ kind: 'text', text: '\u00a0　text' }], 'text'],
  ['LeadingFEFFTrimmed', [{ kind: 'text', text: '\ufefftext' }], 'text'],
  ['LeadingSpaceBeforeNBSP', [{ kind: 'text', text: '　\u00a0text' }], '　text'],
  ['TrailingWhitespaceTrimmed', [{ kind: 'text', text: '\t　text　' }], '\t　text'],
  [
    'WhitespaceBetweenInline',
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '\n' },
      { kind: 'text', text: '後' },
    ],
    '前\n後',
  ],
  [
    'SpaceBetweenInline',
    [
      { kind: 'text', text: 'Hello' },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: 'world' },
    ],
    'Hello world',
  ],
  [
    'FullWidthSpaceBeforeRuby',
    [
      { kind: 'text', text: '前　' },
      { kind: 'ruby', base: '漢字', reading: 'かんじ' },
    ],
    '前　漢字（かんじ）',
  ],
  [
    'BrBeforeRuby',
    [
      { kind: 'text', text: '一' },
      { kind: 'text', text: '\n' },
      { kind: 'ruby', base: '漢字', reading: 'かんじ' },
    ],
    '一\n漢字（かんじ）',
  ],
  [
    'SpaceBetweenRubies',
    [
      { kind: 'ruby', base: '甲', reading: 'あ' },
      { kind: 'text', text: ' ' },
      { kind: 'ruby', base: '乙', reading: 'い' },
    ],
    '甲（あ） 乙（い）',
  ],
  ['BlankLine', [{ kind: 'text', text: '\n' }], ''],
  ['WhitespaceOnly', [{ kind: 'text', text: '   ' }], ''],
  ['RubyWithoutReading', [{ kind: 'ruby', base: '漢字', reading: '' }], '漢字'],
  [
    'TextAroundRubyWithoutRt',
    [
      { kind: 'text', text: '前' },
      { kind: 'ruby', base: '漢字', reading: '' },
      { kind: 'text', text: '後' },
    ],
    '前漢字後',
  ],
  [
    'NestedInline',
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '中' },
      { kind: 'text', text: '後' },
    ],
    '前中後',
  ],
  [
    'RubyTrimsBaseAndReading',
    [{ kind: 'ruby', base: ' 漢字 ', reading: ' かんじ ' }],
    '漢字（かんじ）',
  ],
  ['BlankReadingRubyWithPadding', [{ kind: 'ruby', base: ' 漢字 ', reading: '   ' }], '漢字'],
  [
    'Br',
    [
      { kind: 'text', text: '一' },
      { kind: 'text', text: '\n' },
      { kind: 'text', text: '二' },
    ],
    '一\n二',
  ],
  ['FormattingWhitespace', [{ kind: 'text', text: '\n  文章\n' }], '  文章'],
];

// FR-TRANS-03, FR-TRANS-15, FR-TRANS-11, TR-11, TR-12, TR-93: raw parts render to one source string per paragraph.
test.each(shapingCases)(
  'TestShapeEpisode_%s_Shaped_MatchesExpectedText',
  (_case, parts, expected) => {
    expect(shapeEpisode(rawEpisode(parts)).body[0]?.text).toBe(expected);
  },
);

// FR-TRANS-11, FR-TRANS-16, TR-05, TR-09, TR-11, TR-93: shaping keeps identity, titles and item IDs while preserving paragraph indentation.
test('TestShapeEpisode_RawEpisode_Shaped_PreservesIdentityAndItemIDs', () => {
  const raw: RawEpisode = {
    site: 'narou',
    workId: 'n1234ab',
    episodeId: '1',
    workTitle: [{ kind: 'text', text: '作品名' }],
    episodeTitle: {
      id: '1:title',
      section: 'title',
      parts: [{ kind: 'text', text: '第一話' }],
    },
    preface: [
      {
        id: '1:preface:0',
        section: 'preface',
        parts: [{ kind: 'text', text: '前書き' }],
      },
    ],
    body: [
      {
        id: '1:body:0',
        section: 'body',
        parts: [
          { kind: 'text', text: ' 前' },
          { kind: 'ruby', base: ' 漢字 ', reading: ' かんじ ' },
          { kind: 'text', text: '後 ' },
        ],
      },
      { id: '1:body:1', section: 'body', parts: [] },
    ],
    afterword: [
      {
        id: '1:afterword:0',
        section: 'afterword',
        parts: [{ kind: 'text', text: '後書き' }],
      },
    ],
  };
  expect(shapeEpisode(raw)).toEqual({
    site: 'narou',
    workId: 'n1234ab',
    episodeId: '1',
    workTitle: '作品名',
    episodeTitle: { id: '1:title', section: 'title', text: '第一話' },
    preface: [{ id: '1:preface:0', section: 'preface', text: '前書き' }],
    body: [
      { id: '1:body:0', section: 'body', text: ' 前漢字（かんじ）後' },
      { id: '1:body:1', section: 'body', text: '' },
    ],
    afterword: [{ id: '1:afterword:0', section: 'afterword', text: '後書き' }],
    sourceFingerprint: sourceFingerprint(raw),
  });
});

// FR-TRANS-15, TR-09, TR-12: ruby readings in both titles shape to base（reading）.
test('TestShapeEpisode_RubyTitles_Shaped_KeepsBaseAndReading', () => {
  const raw: RawEpisode = {
    ...rawEpisode([{ kind: 'text', text: '本文' }]),
    workTitle: [{ kind: 'ruby', base: ' 作品 ', reading: ' さくひん ' }],
    episodeTitle: {
      id: '202:title',
      section: 'title',
      parts: [{ kind: 'ruby', base: ' 強敵 ', reading: ' とも ' }],
    },
  };
  const shaped = shapeEpisode(raw);
  expect(shaped.workTitle).toBe('作品（さくひん）');
  expect(shaped.episodeTitle.text).toBe('強敵（とも）');
});

// TR-104: blank title parts shape to empty text.
test('TestShapeEpisode_BlankTitles_Shaped_Empty', () => {
  const raw: RawEpisode = {
    ...rawEpisode([{ kind: 'text', text: '本文' }]),
    workTitle: [{ kind: 'text', text: '   ' }],
    episodeTitle: { id: '202:title', section: 'title', parts: [] },
  };
  const shaped = shapeEpisode(raw);
  expect(shaped.workTitle).toBe('');
  expect(shaped.episodeTitle.text).toBe('');
});

// FR-TRANS-11, FR-TRANS-16, TR-93: titles are fully trimmed while paragraph-leading indentation is preserved.
test('TestShapeEpisode_TitlesWithOuterWhitespace_Shaped_Trimmed', () => {
  const raw: RawEpisode = {
    ...rawEpisode([{ kind: 'text', text: '　本文' }]),
    workTitle: [{ kind: 'text', text: '　作品名　' }],
    episodeTitle: {
      id: '202:title',
      section: 'title',
      parts: [{ kind: 'text', text: '\n 第一話 ' }],
    },
  };
  const shaped = shapeEpisode(raw);
  expect(shaped.workTitle).toBe('作品名');
  expect(shaped.episodeTitle.text).toBe('第一話');
  expect(shaped.body[0]?.text).toBe('　本文');
});

// FR-TRANS-11, TR-93: preface, body and afterword paragraphs preserve leading indentation.
test('TestShapeEpisode_SectionParagraphs_Shaped_PreserveLeadingIndentation', () => {
  const raw: RawEpisode = {
    ...rawEpisode([{ kind: 'text', text: ' 本文' }]),
    preface: [
      {
        id: '202:preface:0',
        section: 'preface',
        parts: [{ kind: 'text', text: '　前書き' }],
      },
    ],
    afterword: [
      {
        id: '202:afterword:0',
        section: 'afterword',
        parts: [{ kind: 'text', text: '\t後書き' }],
      },
    ],
  };
  const shaped = shapeEpisode(raw);
  expect(shaped.preface[0]?.text).toBe('　前書き');
  expect(shaped.body[0]?.text).toBe(' 本文');
  expect(shaped.afterword[0]?.text).toBe('\t後書き');
});
