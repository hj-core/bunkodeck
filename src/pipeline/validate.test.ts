import { expect, test } from 'vitest';
import type { ProviderReply } from '@/domain/provider';
import type { Paragraph, TranslatedParagraph } from '@/domain/translation';
import type { ValidatedReply } from './validate';
import { validateReply } from './validate';

const text = (id: string, source: string): Paragraph => ({
  id,
  parts: [{ kind: 'text', text: source }],
});

const empty = (id: string): Paragraph => ({ id, parts: [] });

const translation = (id: string, target: string): TranslatedParagraph => ({ id, text: target });

const cases: Array<[string, Paragraph[], ProviderReply, ValidatedReply]> = [
  [
    'ValidReply',
    [text('1:0', '原文')],
    { translations: [translation('1:0', '訳文')] },
    { translations: [translation('1:0', '訳文')], missing: [] },
  ],
  [
    'UnknownIDDropped',
    [text('1:0', '原文')],
    { translations: [translation('1:0', '訳文'), translation('9:9', '余分')] },
    { translations: [translation('1:0', '訳文')], missing: [] },
  ],
  [
    'DuplicateKeepsFirst',
    [text('1:0', '原文')],
    { translations: [translation('1:0', '第一'), translation('1:0', '第二')] },
    { translations: [translation('1:0', '第一')], missing: [] },
  ],
  [
    'MissingIDReported',
    [text('1:0', '原文'), text('1:1', '原文')],
    { translations: [translation('1:0', '訳文')] },
    { translations: [translation('1:0', '訳文')], missing: ['1:1'] },
  ],
  [
    'EmptyTextForNonEmptySource',
    [text('1:0', '原文')],
    { translations: [translation('1:0', '')] },
    { translations: [], missing: ['1:0'] },
  ],
  [
    'EmptyTextForEmptySource',
    [empty('1:1')],
    { translations: [translation('1:1', '')] },
    { translations: [translation('1:1', '')], missing: [] },
  ],
  [
    'EmptyTextForEmptyTextParts',
    [{ id: '1:2', parts: [{ kind: 'text', text: '' }] }],
    { translations: [translation('1:2', '')] },
    { translations: [translation('1:2', '')], missing: [] },
  ],
  [
    'EmptyTextForRubySource',
    [{ id: '1:3', parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }] }],
    { translations: [translation('1:3', '')] },
    { translations: [], missing: ['1:3'] },
  ],
  [
    'ReplyOrderIgnored',
    [text('1:0', '原文'), text('1:1', '原文')],
    { translations: [translation('1:1', '二'), translation('1:0', '一')] },
    {
      translations: [translation('1:0', '一'), translation('1:1', '二')],
      missing: [],
    },
  ],
];

// TR-16: the requested IDs are kept in order, and the missing ones are reported.
test.each(cases)(
  'TestValidateReply_%s_Checked_MatchesExpected',
  (_case, requested, reply, expected) => {
    expect(validateReply(requested, reply)).toEqual(expected);
  },
);
