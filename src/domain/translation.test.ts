import { expect, test } from 'vitest';
import {
  type EpisodeRecordKeyInput,
  episodeRecordKey,
  episodeRecordPrefix,
  TranslationError,
} from './translation';

// TR-20: a translation error keeps its code and cause.
test('TestTranslationError_CodeAndCause_Constructed_Kept', () => {
  const cause = new Error('upstream');
  const error = new TranslationError('rate-limit', 'limited', { cause });
  expect(error.code).toBe('rate-limit');
  expect(error.cause).toBe(cause);
  expect(error.name).toBe('TranslationError');
});

// TR-18: a translation error can carry the provider's retry delay.
test('TestTranslationError_RetryAfterMs_Constructed_Kept', () => {
  expect(new TranslationError('rate-limit', 'limited', { retryAfterMs: 2000 }).retryAfterMs).toBe(
    2000,
  );
  expect(new TranslationError('rate-limit', 'limited').retryAfterMs).toBeUndefined();
});

const base: EpisodeRecordKeyInput = {
  kind: 'translation',
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
};

const variants: Array<[string, EpisodeRecordKeyInput]> = [
  ['Kind', { ...base, kind: 'checkpoint' }],
  ['Site', { ...base, site: 'narou' }],
  ['WorkId', { ...base, workId: '102' }],
  ['EpisodeId', { ...base, episodeId: '203' }],
];

// TR-22: the key is a pure function of its input.
test('TestEpisodeRecordKey_SameInput_Computed_Stable', () => {
  expect(episodeRecordKey(base)).toBe(episodeRecordKey({ ...base }));
});

// TR-22: every component takes part in the key.
test.each(variants)('TestEpisodeRecordKey_Changed%s_Computed_DifferentKey', (_case, variant) => {
  expect(episodeRecordKey(variant)).not.toBe(episodeRecordKey(base));
});

// TR-22: the translation and the checkpoint use their own prefixes.
test('TestEpisodeRecordKey_EachKind_Computed_Prefixed', () => {
  expect(episodeRecordKey({ ...base, kind: 'translation' })).toBe('translation:kakuyomu:101:202');
  expect(episodeRecordKey({ ...base, kind: 'checkpoint' })).toBe('checkpoint:kakuyomu:101:202');
});

// TR-22: each record kind has its own key prefix.
test('TestEpisodeRecordPrefix_EachKind_Returned_Prefixed', () => {
  expect(episodeRecordPrefix('translation')).toBe('translation:');
  expect(episodeRecordPrefix('checkpoint')).toBe('checkpoint:');
});
