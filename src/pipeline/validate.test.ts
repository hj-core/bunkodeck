import { expect, test } from 'vitest';
import type { ProviderReply, TranslatedItem } from '@/domain/provider';
import type { Paragraph, TranslationItem } from '@/domain/translation';
import type { ValidatedReply } from './validate';
import { validateReply } from './validate';

const text = (id: string, source: string): Paragraph => ({
  id,
  section: 'body',
  text: source,
});

const empty = (id: string): Paragraph => ({ id, section: 'body', text: '' });

const translation = (id: string, target: string): TranslatedItem => ({ id, text: target });

const cases: Array<[string, TranslationItem[], ProviderReply, ValidatedReply]> = [
  [
    'ValidReply',
    [text('1:body:0', '原文')],
    { translations: [translation('1:body:0', '訳文')] },
    { translations: [translation('1:body:0', '訳文')], missingIds: [] },
  ],
  [
    'UnknownIDDropped',
    [text('1:body:0', '原文')],
    { translations: [translation('1:body:0', '訳文'), translation('9:body:9', '余分')] },
    { translations: [translation('1:body:0', '訳文')], missingIds: [] },
  ],
  [
    'DuplicateKeepsFirst',
    [text('1:body:0', '原文')],
    {
      translations: [translation('1:body:0', '第一'), translation('1:body:0', '第二')],
    },
    { translations: [translation('1:body:0', '第一')], missingIds: [] },
  ],
  [
    'MissingIDReported',
    [text('1:body:0', '原文'), text('1:body:1', '原文')],
    { translations: [translation('1:body:0', '訳文')] },
    { translations: [translation('1:body:0', '訳文')], missingIds: ['1:body:1'] },
  ],
  [
    'EmptyTextForNonEmptySource',
    [text('1:body:0', '原文')],
    { translations: [translation('1:body:0', '')] },
    { translations: [], missingIds: ['1:body:0'] },
  ],
  [
    'EmptyTextForEmptySource',
    [empty('1:body:1')],
    { translations: [translation('1:body:1', '')] },
    { translations: [translation('1:body:1', '')], missingIds: [] },
  ],
  [
    'InventedTextForBlankSource',
    [empty('1:body:7')],
    { translations: [translation('1:body:7', '捏造')] },
    { translations: [translation('1:body:7', '')], missingIds: [] },
  ],
  [
    'MissingBlankSourceReported',
    [empty('1:body:8')],
    { translations: [] },
    { translations: [], missingIds: ['1:body:8'] },
  ],
  [
    'EmptyTextForRubySource',
    [text('1:body:3', '強敵（とも）')],
    { translations: [translation('1:body:3', '')] },
    { translations: [], missingIds: ['1:body:3'] },
  ],
  [
    'BlankTextForNonEmptySource',
    [text('1:body:4', '原文')],
    { translations: [translation('1:body:4', '   ')] },
    { translations: [], missingIds: ['1:body:4'] },
  ],
  [
    'BlankTextForBlankSource',
    [empty('1:body:5')],
    { translations: [translation('1:body:5', '   ')] },
    { translations: [translation('1:body:5', '')], missingIds: [] },
  ],
  [
    'ReplyOrderIgnored',
    [text('1:body:0', '原文'), text('1:body:1', '原文')],
    {
      translations: [translation('1:body:1', '二'), translation('1:body:0', '一')],
    },
    {
      translations: [translation('1:body:0', '一'), translation('1:body:1', '二')],
      missingIds: [],
    },
  ],
  [
    'RestoresFullWidthPrefix',
    [text('1:body:0', '　原文')],
    { translations: [translation('1:body:0', '訳文')] },
    { translations: [translation('1:body:0', '　訳文')], missingIds: [] },
  ],
  [
    'RestoresAsciiPrefixAndTrimsReply',
    [text('1:body:0', ' 原文')],
    { translations: [translation('1:body:0', ' 訳文 ')] },
    { translations: [translation('1:body:0', ' 訳文')], missingIds: [] },
  ],
  [
    'RestoresTabPrefix',
    [text('1:body:0', '\t原文')],
    { translations: [translation('1:body:0', '訳文')] },
    { translations: [translation('1:body:0', '\t訳文')], missingIds: [] },
  ],
  [
    'TrimsReplyWithoutSourcePrefix',
    [text('1:body:0', '原文')],
    { translations: [translation('1:body:0', ' 訳文 ')] },
    { translations: [translation('1:body:0', '訳文')], missingIds: [] },
  ],
  [
    'PreservesInternalWhitespace',
    [text('1:body:0', '　原文')],
    { translations: [translation('1:body:0', '　訳\n  文 ')] },
    { translations: [translation('1:body:0', '　訳\n  文')], missingIds: [] },
  ],
  [
    'TitleOuterWhitespaceTrimmed',
    [{ id: '1:title', section: 'title', text: '第一話' }],
    { translations: [translation('1:title', ' 訳題 ')] },
    { translations: [translation('1:title', '訳題')], missingIds: [] },
  ],
];

// FR-TRANS-05, FR-TRANS-11, TR-16, TR-110, TR-95: the requested IDs are kept in order, accepted translations are normalized and restored, and missing IDs are reported.
test.each(cases)(
  'TestValidateReply_%s_Checked_MatchesExpected',
  (_case, requestedItems, reply, expected) => {
    expect(validateReply(requestedItems, reply)).toEqual(expected);
  },
);
