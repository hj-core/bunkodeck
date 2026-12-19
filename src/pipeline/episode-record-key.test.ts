import { expect, test } from 'vitest';
import type { EpisodeRecordKeyInput } from './episode-record-key';
import { episodeRecordKey, episodeRecordPrefix, matchesProviderModel } from './episode-record-key';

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

// TR-26: a checkpoint resumes only with the same provider and model.
test('TestMatchesProviderModel_ProviderOrModelMismatch_Checked_Rejected', () => {
  const stored = { provider: 'opencode-go', model: 'm1' } as const;
  expect(matchesProviderModel(stored, { provider: 'opencode-go', model: 'm1' })).toBe(true);
  expect(matchesProviderModel(stored, { provider: 'gemini', model: 'm1' })).toBe(false);
  expect(matchesProviderModel(stored, { provider: 'opencode-go', model: 'm2' })).toBe(false);
});
