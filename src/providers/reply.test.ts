import { expect, test } from 'vitest';
import type { ProviderReply } from '@/domain/provider';
import { TranslationError } from '@/domain/translation';
import { parseReplyContent } from './reply';

const validCases: Array<[string, string, ProviderReply]> = [
  [
    'OneTranslation',
    '{"translations":[{"id":"1:0","text":"訳文"}]}',
    { translations: [{ id: '1:0', text: '訳文' }] },
  ],
  ['EmptyList', '{"translations":[]}', { translations: [] }],
  [
    'FencedJson',
    '```json\n{"translations":[{"id":"1:0","text":"訳文"}]}\n```',
    { translations: [{ id: '1:0', text: '訳文' }] },
  ],
  ['FencedUntagged', '```\n{"translations":[]}\n```', { translations: [] }],
];

// TR-16, TR-19: valid model content parses into the reply, fenced or not.
test('TestParseReplyContent_ValidContent_Checked_Parsed', () => {
  for (const [name, text, expected] of validCases) {
    expect(parseReplyContent(text), name).toEqual(expected);
  }
});

const invalidCases: Array<[string, string]> = [
  ['NotJson', 'not json'],
  ['MissingText', '{"translations":[{"id":"1:0"}]}'],
  ['EmptyId', '{"translations":[{"id":"","text":"訳"}]}'],
  ['WrongShape', '{"translations":{"id":"1:0"}}'],
  ['FencedWithProse', 'here ```json\n{"translations":[]}\n```'],
  ['FencedInvalidBody', '```json\nSECRET\n```'],
];

// TR-16, TR-19, TR-20: invalid model content is the malformed-reply error.
test('TestParseReplyContent_InvalidContent_Checked_Rejected', () => {
  for (const [name, text] of invalidCases) {
    expect(() => parseReplyContent(text), name).toThrow(TranslationError);
  }
});

// TR-35: the malformed-reply error carries no reply text.
test('TestParseReplyContent_InvalidContent_Rejected_MessageFixed', () => {
  expect(() => parseReplyContent('```json\nSECRET\n```')).toThrow('provider reply is malformed');
});
