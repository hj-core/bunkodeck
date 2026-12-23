// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import type { ParagraphPart } from '@/domain/translation';
import { readParagraphParts } from './reading';

/** Reads one paragraph built from the HTML. */
function partsOf(html: string): ParagraphPart[] {
  const paragraph = document.createElement('p');
  paragraph.innerHTML = html;
  return readParagraphParts(paragraph);
}

const cases: Array<[string, string, ParagraphPart[]]> = [
  ['PlainText', '文章', [{ kind: 'text', text: '文章' }]],
  ['OuterWhitespace', ' 文章 ', [{ kind: 'text', text: '文章' }]],
  [
    'WhitespaceBetweenInline',
    '<span>前</span>\n<span>後</span>',
    [{ kind: 'text', text: '前\n後' }],
  ],
  [
    'SpaceBetweenInline',
    '<span>Hello</span> <span>world</span>',
    [{ kind: 'text', text: 'Hello world' }],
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
      { kind: 'text', text: '一\n' },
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
  ['BlankLine', '<br>', []],
  ['WhitespaceOnly', '   ', []],
  ['RubyWithoutReading', '<ruby>漢字</ruby>', [{ kind: 'text', text: '漢字' }]],
];

// TR-11, TR-12: the paragraph parts keep internal whitespace and trim only the edges.
test.each(cases)('TestReadParagraphParts_%s_Read_MatchesExpected', (_case, html, expected) => {
  expect(partsOf(html)).toEqual(expected);
});
