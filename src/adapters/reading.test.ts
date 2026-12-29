// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import type { ParagraphPart } from '@/domain/site';
import { createPageBuilder } from './fixtures/page.fixture';
import { createEpisodeReading, readParagraphParts } from './reading';

/** Reads one paragraph built from the HTML. */
function partsOf(html: string): ParagraphPart[] {
  const paragraph = document.createElement('p');
  paragraph.innerHTML = html;
  return readParagraphParts(paragraph);
}

const cases: Array<[string, string, ParagraphPart[]]> = [
  ['PlainText', '文章', [{ kind: 'text', text: '文章' }]],
  ['OuterWhitespace', ' 文章 ', [{ kind: 'text', text: ' 文章 ' }]],
  [
    'WhitespaceBetweenInline',
    '<span>前</span>\n<span>後</span>',
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '\n' },
      { kind: 'text', text: '後' },
    ],
  ],
  [
    'SpaceBetweenInline',
    '<span>Hello</span> <span>world</span>',
    [
      { kind: 'text', text: 'Hello' },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: 'world' },
    ],
  ],
  [
    'FullWidthSpaceBeforeRuby',
    '前　<ruby>漢字<rt>かんじ</rt></ruby>',
    [
      { kind: 'text', text: '前　' },
      { kind: 'ruby', base: '漢字', reading: 'かんじ' },
    ],
  ],
  [
    'BrBeforeRuby',
    '一<br><ruby>漢字<rt>かんじ</rt></ruby>',
    [
      { kind: 'text', text: '一' },
      { kind: 'text', text: '\n' },
      { kind: 'ruby', base: '漢字', reading: 'かんじ' },
    ],
  ],
  [
    'SpaceBetweenRubies',
    '<ruby>甲<rt>あ</rt></ruby> <ruby>乙<rt>い</rt></ruby>',
    [
      { kind: 'ruby', base: '甲', reading: 'あ' },
      { kind: 'text', text: ' ' },
      { kind: 'ruby', base: '乙', reading: 'い' },
    ],
  ],
  ['BlankLine', '<br>', [{ kind: 'text', text: '\n' }]],
  ['WhitespaceOnly', '   ', [{ kind: 'text', text: '   ' }]],
  ['RubyWithoutReading', '<ruby>漢字</ruby>', [{ kind: 'ruby', base: '漢字', reading: '' }]],
  [
    'PaddedRuby',
    '<ruby> 漢字 <rt> かんじ </rt></ruby>',
    [{ kind: 'ruby', base: ' 漢字 ', reading: ' かんじ ' }],
  ],
  [
    'WhitespaceOnlyReading',
    '<ruby>漢字<rt>   </rt></ruby>',
    [{ kind: 'ruby', base: '漢字', reading: '   ' }],
  ],
  [
    'SkipsScriptAndStyle',
    '前<script>消す</script><style>消す</style>後',
    [
      { kind: 'text', text: '前' },
      { kind: 'text', text: '後' },
    ],
  ],
  [
    'SkipsScriptAndStyleInRuby',
    '<ruby>漢<script>消す</script><style>消す</style>字<rt>かんじ</rt></ruby>',
    [{ kind: 'ruby', base: '漢字', reading: 'かんじ' }],
  ],
];

// FR-TRANS-03, TR-11, TR-12: the adapter reads raw parts without merging or trimming.
test.each(cases)('TestReadParagraphParts_%s_Read_MatchesExpected', (_case, html, expected) => {
  expect(partsOf(html)).toEqual(expected);
});

const reading = createEpisodeReading({
  workTitle: ['.work-title'],
  shortStoryWorkTitle: ['.short-story-title'],
  episodeTitle: ['.episode-title'],
  body: '.body',
  bodyParagraph: '.body p',
});
const pageAt = createPageBuilder('https://example.com/');

// TR-10: the work title is the first non-empty trimmed selector match.
test('TestEpisodeReadingWorkTitle_Present_Read_Trimmed', () => {
  const page = pageAt('<p class="work-title">  テスト作品  </p>');
  expect(reading.readWorkTitle(page)).toBe('テスト作品');
});

// TR-10: absent or blank work-title selectors read empty text.
test('TestEpisodeReadingWorkTitle_AbsentOrBlank_Read_Empty', () => {
  expect(reading.readWorkTitle(pageAt(''))).toBe('');
  expect(reading.readWorkTitle(pageAt('<p class="work-title">   </p>'))).toBe('');
});

// TR-10: a short story uses its short-story work-title selectors.
test('TestEpisodeReadingWorkTitle_ShortStory_Read_ShortStoryTitle', () => {
  const page = pageAt(
    '<p class="work-title">連載作品</p><h1 class="short-story-title">短編作品</h1>',
  );
  expect(reading.readWorkTitle(page, true)).toBe('短編作品');
});

// TR-10: the episode title is read trimmed, or empty when absent or blank.
test('TestEpisodeReadingEpisodeTitle_PresentOrBlank_Read_TrimmedOrEmpty', () => {
  expect(reading.readEpisodeTitle(pageAt('<h1 class="episode-title"> 第一話 </h1>'))).toBe(
    '第一話',
  );
  expect(reading.readEpisodeTitle(pageAt('<h1 class="episode-title">  </h1>'))).toBe('');
  expect(reading.readEpisodeTitle(pageAt(''))).toBe('');
});
