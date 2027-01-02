import { expect, test } from 'vitest';
import type { ModelChoice } from '@/domain/provider';
import type { Checkpoint, StoredTranslation } from '@/domain/translation';
import type {
  CheckpointResumeDecisionInput,
  StoredTranslationDecision,
  StoredTranslationDecisionInput,
} from './lookup';
import { decideCheckpointResume, decideStoredTranslation } from './lookup';

const fingerprint = 'a1b2c3d4e5f60718';

const storedTranslation: StoredTranslation = {
  version: 5,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '訳題',
  paragraphs: [{ id: '202:body:0', text: '訳文' }],
  sourceFingerprint: fingerprint,
  updatedAtMs: 1000,
};

const unknownStoredTranslation: StoredTranslation = {
  ...storedTranslation,
  sourceFingerprint: null,
};

const checkpoint: Checkpoint = storedTranslation;

const unknownCheckpoint: Checkpoint = unknownStoredTranslation;

const activeModel: ModelChoice = { provider: 'opencode-go', model: 'm1' };

const lookupCases: Array<[string, StoredTranslationDecisionInput, StoredTranslationDecision]> = [
  [
    'NullRecord',
    { storedTranslation: null, currentSourceFingerprint: fingerprint },
    { kind: 'miss' },
  ],
  [
    'MatchingFingerprint',
    { storedTranslation, currentSourceFingerprint: fingerprint },
    { kind: 'hit', storedTranslation, stale: false },
  ],
  [
    'DifferentFingerprint',
    { storedTranslation, currentSourceFingerprint: 'ffffffffffffffff' },
    { kind: 'hit', storedTranslation, stale: true },
  ],
  [
    'StoredNull',
    { storedTranslation: unknownStoredTranslation, currentSourceFingerprint: fingerprint },
    { kind: 'hit', storedTranslation: unknownStoredTranslation, stale: false },
  ],
  [
    'CurrentNull',
    { storedTranslation, currentSourceFingerprint: null },
    { kind: 'hit', storedTranslation, stale: false },
  ],
];

const resumeCases: Array<[string, CheckpointResumeDecisionInput, Checkpoint | null]> = [
  [
    'MatchingModelAndFingerprint',
    { checkpoint, activeModel, currentSourceFingerprint: fingerprint },
    checkpoint,
  ],
  [
    'NullCheckpoint',
    { checkpoint: null, activeModel, currentSourceFingerprint: fingerprint },
    null,
  ],
  ['NullModel', { checkpoint, activeModel: null, currentSourceFingerprint: fingerprint }, null],
  [
    'ProviderMismatch',
    {
      checkpoint,
      activeModel: { provider: 'opencode-zen', model: 'm1' },
      currentSourceFingerprint: fingerprint,
    },
    null,
  ],
  [
    'ModelMismatch',
    {
      checkpoint,
      activeModel: { provider: 'opencode-go', model: 'm2' },
      currentSourceFingerprint: fingerprint,
    },
    null,
  ],
  [
    'StoredNullFingerprint',
    { checkpoint: unknownCheckpoint, activeModel, currentSourceFingerprint: fingerprint },
    null,
  ],
  ['CurrentNullFingerprint', { checkpoint, activeModel, currentSourceFingerprint: null }, null],
  [
    'DifferentFingerprint',
    { checkpoint, activeModel, currentSourceFingerprint: 'ffffffffffffffff' },
    null,
  ],
];

// FR-CACHE-07, FR-CACHE-08, TR-28, TR-74: the record is returned for its episode,
// and a changed source is reported stale while an unknown fingerprint is not stale.
test.each(lookupCases)(
  'TestDecideStoredTranslation_%s_Checked_MatchesExpected',
  (_case, input, expected) => {
    expect(decideStoredTranslation(input)).toEqual(expected);
  },
);

// TR-26, TR-72: a checkpoint resumes only on a matching provider, model and source fingerprint.
test.each(resumeCases)(
  'TestDecideCheckpointResume_%s_Checked_MatchesExpected',
  (_case, input, expected) => {
    expect(decideCheckpointResume(input)).toBe(expected);
  },
);
