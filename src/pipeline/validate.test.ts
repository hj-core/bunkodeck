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
    [{ id: '1:7', parts: [{ kind: 'text', text: '   ' }] }],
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
    'EmptyTextForEmptyTextParts',
    [{ id: '1:2', parts: [{ kind: 'text', text: '' }] }],
    { translations: [translation('1:2', '')] },
    { translations: [translation('1:2', '')], missingIds: [] },
  ],
  [
    'EmptyTextForRubySource',
    [{ id: '1:3', parts: [{ kind: 'ruby', base: '強敵', reading: 'とも' }] }],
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
    'EmptyTextForNewlineSource',
    [{ id: '1:6', parts: [{ kind: 'text', text: '\n' }] }],
    { translations: [translation('1:6', '')] },
    { translations: [translation('1:6', '')], missingIds: [] },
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

// TR-16: the requested IDs are kept in order, and the missing ones are reported.
test.each(cases)(
  'TestValidateReply_%s_Checked_MatchesExpected',
  (_case, requestedParagraphs, reply, expected) => {
    expect(validateReply(requestedParagraphs, reply)).toEqual(expected);
  },
);
