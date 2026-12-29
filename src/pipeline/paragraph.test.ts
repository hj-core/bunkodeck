import { expect, test } from 'vitest';
import type { ParagraphPart, RawEpisode } from '@/domain/site';
import { shapeEpisode } from './paragraph';
import { sourceFingerprint } from './source-fingerprint';

/** Builds a raw episode with one paragraph of the given raw parts. */
function rawEpisode(parts: ParagraphPart[]): RawEpisode {
  return {
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
    workTitle: '作品名',
    episodeTitle: '第一話',
    paragraphs: [{ id: '202:0', parts }],
  };
}

const shapingCases: Array<[string, ParagraphPart[], string]> = [
  ['PlainText', [{ kind: 'text', text: '文章' }], '文章'],
  ['OuterWhitespace', [{ kind: 'text', text: ' 文章 ' }], '文章'],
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
  ['FormattingWhitespace', [{ kind: 'text', text: '\n  文章\n' }], '文章'],
];

// FR-TRANS-03, TR-11, TR-12: raw parts render to one trimmed source string per paragraph.
test.each(shapingCases)(
  'TestShapeEpisode_%s_Shaped_MatchesExpectedText',
  (_case, parts, expected) => {
    expect(shapeEpisode(rawEpisode(parts)).paragraphs[0]?.text).toBe(expected);
  },
);

// TR-05, TR-09, TR-11: shaping keeps the episode identity, titles and paragraph IDs.
test('TestShapeEpisode_RawEpisode_Shaped_PreservesIdentityAndParagraphIDs', () => {
  const raw: RawEpisode = {
    site: 'narou',
    workId: 'n1234ab',
    episodeId: '1',
    workTitle: '作品名',
    episodeTitle: '第一話',
    paragraphs: [
      {
        id: '1:0',
        parts: [
          { kind: 'text', text: ' 前' },
          { kind: 'ruby', base: ' 漢字 ', reading: ' かんじ ' },
          { kind: 'text', text: '後 ' },
        ],
      },
      { id: '1:1', parts: [] },
    ],
  };
  expect(shapeEpisode(raw)).toEqual({
    site: 'narou',
    workId: 'n1234ab',
    episodeId: '1',
    workTitle: '作品名',
    episodeTitle: '第一話',
    paragraphs: [
      { id: '1:0', text: '前漢字（かんじ）後' },
      { id: '1:1', text: '' },
    ],
    sourceFingerprint: sourceFingerprint(raw),
  });
});
