import { expect, test } from 'vitest';
import type { ProviderReply, TranslatedItem } from '@/domain/provider';
import type { TranslationItem } from '@/domain/translation';
import type { ValidatedReply } from './validate';
import { validateReply } from './validate';

const text = (id: string, source: string): TranslationItem => ({
  id,
  text: source,
});

const empty = (id: string): TranslationItem => ({ id, text: '' });

const translation = (id: string, target: string): TranslatedItem => ({ id, text: target });

const cases: Array<[string, TranslationItem[], ProviderReply, ValidatedReply]> = [
  [
    'ValidReply',
    [text('1:0', '原文')],
    { translations: [translation('1:0', '訳文')] },
    { translations: [translation('1:0', '訳文')], missingIds: [] },
  ],
  [
    'UnknownIDDropped',
    [text('1:0', '原文')],
    { translations: [translation('1:0', '訳文'), translation('9:9', '余分')] },
    { translations: [translation('1:0', '訳文')], missingIds: [] },
  ],
  [
    'DuplicateKeepsFirst',
    [text('1:0', '原文')],
    { translations: [translation('1:0', '第一'), translation('1:0', '第二')] },
    { translations: [translation('1:0', '第一')], missingIds: [] },
  ],
  [
    'MissingIDReported',
    [text('1:0', '原文'), text('1:1', '原文')],
    { translations: [translation('1:0', '訳文')] },
    { translations: [translation('1:0', '訳文')], missingIds: ['1:1'] },
  ],
  [
    'EmptyTextForNonEmptySource',
    [text('1:0', '原文')],
    { translations: [translation('1:0', '')] },
    { translations: [], missingIds: ['1:0'] },
  ],
  [
    'EmptyTextForEmptySource',
    [empty('1:1')],
    { translations: [translation('1:1', '')] },
    { translations: [translation('1:1', '')], missingIds: [] },
  ],
  [
    'InventedTextForBlankSource',
    [empty('1:7')],
    { translations: [translation('1:7', '捏造')] },
    { translations: [translation('1:7', '')], missingIds: [] },
  ],
  [
    'MissingBlankSourceReported',
    [empty('1:8')],
    { translations: [] },
    { translations: [], missingIds: ['1:8'] },
  ],
  [
    'EmptyTextForRubySource',
    [text('1:3', '強敵（とも）')],
    { translations: [translation('1:3', '')] },
    { translations: [], missingIds: ['1:3'] },
  ],
  [
    'BlankTextForNonEmptySource',
    [text('1:4', '原文')],
    { translations: [translation('1:4', '   ')] },
    { translations: [], missingIds: ['1:4'] },
  ],
  [
    'BlankTextForBlankSource',
    [empty('1:5')],
    { translations: [translation('1:5', '   ')] },
    { translations: [translation('1:5', '')], missingIds: [] },
  ],
  [
    'ReplyOrderIgnored',
    [text('1:0', '原文'), text('1:1', '原文')],
    { translations: [translation('1:1', '二'), translation('1:0', '一')] },
    {
      translations: [translation('1:0', '一'), translation('1:1', '二')],
      missingIds: [],
    },
  ],
];

// FR-TRANS-05, TR-16: the requested IDs are kept in order, and the missing ones are reported.
test.each(cases)(
  'TestValidateReply_%s_Checked_MatchesExpected',
  (_case, requestedItems, reply, expected) => {
    expect(validateReply(requestedItems, reply)).toEqual(expected);
  },
);
