import { expect, test } from 'vitest';
import type { Paragraph } from '@/domain/translation';
import { paragraphLength, renderParagraph } from './paragraph';

/** Builds one text paragraph. */
function text(id: string, content: string): Paragraph {
  return { id, parts: [{ kind: 'text', text: content }] };
}

const renderCases: Array<[string, Paragraph, string]> = [
  ['Empty', { id: '900:0', parts: [] }, ''],
  ['Text', text('900:1', 'こんにちは'), 'こんにちは'],
  [
    'Ruby',
    { id: '900:2', parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }] },
    '強敵（とも）',
  ],
  [
    'Mixed',
    {
      id: '900:3',
      parts: [
        { kind: 'text', text: '前' },
        { kind: 'ruby', base: '剣', reading: 'つるぎ' },
        { kind: 'text', text: '後' },
      ],
    },
    '前剣（つるぎ）後',
  ],
];

// TR-12: a ruby part renders as base（reading）, and the parts join in order.
test.each(renderCases)(
  'TestRenderParagraph_%sParts_Rendered_Joined',
  (_case, paragraph, expected) => {
    expect(renderParagraph(paragraph)).toBe(expected);
  },
);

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
  // A ruby pair whose base is a surrogate pair: the part lengths still add up.
  ['AstralRuby', { id: '900:5', parts: [{ kind: 'ruby', base: '𠮷', reading: 'きち' }] }],
];

// TR-13: the measure is the length of the text the prompt sends.
test.each(measureCases)(
  'TestParagraphLength_%s_Measured_MatchesPromptRendering',
  (_case, paragraph) => {
    expect(paragraphLength(paragraph)).toBe(renderParagraph(paragraph).length);
  },
);
