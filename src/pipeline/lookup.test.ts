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

const record: StoredTranslation = {
  version: 3,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  sourceFingerprint: fingerprint,
  paragraphs: [{ id: '202:0', text: '訳文' }],
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  updatedAtMs: 1000,
};

const unknownRecord: StoredTranslation = { ...record, sourceFingerprint: null };

const checkpoint: Checkpoint = record;

const unknownCheckpoint: Checkpoint = unknownRecord;

const activeModel: ModelChoice = { provider: 'opencode-go', model: 'm1' };

const lookupCases: Array<[string, StoredTranslationDecisionInput, StoredTranslationDecision]> = [
  ['NullRecord', { record: null, sourceFingerprint: fingerprint }, { kind: 'miss' }],
  [
    'MatchingFingerprint',
    { record, sourceFingerprint: fingerprint },
    { kind: 'hit', record, stale: false },
  ],
  [
    'DifferentFingerprint',
    { record, sourceFingerprint: 'ffffffffffffffff' },
    { kind: 'hit', record, stale: true },
  ],
  [
    'StoredNull',
    { record: unknownRecord, sourceFingerprint: fingerprint },
    { kind: 'hit', record: unknownRecord, stale: false },
  ],
  ['CurrentNull', { record, sourceFingerprint: null }, { kind: 'hit', record, stale: false }],
];

const resumeCases: Array<[string, CheckpointResumeDecisionInput, Checkpoint | null]> = [
  [
    'MatchingModelAndFingerprint',
    { checkpoint, activeModel, sourceFingerprint: fingerprint },
    checkpoint,
  ],
  ['NullCheckpoint', { checkpoint: null, activeModel, sourceFingerprint: fingerprint }, null],
  ['NullModel', { checkpoint, activeModel: null, sourceFingerprint: fingerprint }, null],
  [
    'ProviderMismatch',
    {
      checkpoint,
      activeModel: { provider: 'opencode-zen', model: 'm1' },
      sourceFingerprint: fingerprint,
    },
    null,
  ],
  [
    'ModelMismatch',
    {
      checkpoint,
      activeModel: { provider: 'opencode-go', model: 'm2' },
      sourceFingerprint: fingerprint,
    },
    null,
  ],
  [
    'StoredNullFingerprint',
    { checkpoint: unknownCheckpoint, activeModel, sourceFingerprint: fingerprint },
    null,
  ],
  ['CurrentNullFingerprint', { checkpoint, activeModel, sourceFingerprint: null }, null],
  [
    'DifferentFingerprint',
    { checkpoint, activeModel, sourceFingerprint: 'ffffffffffffffff' },
    null,
  ],
];

// TR-28: the record is returned for its episode, and a changed source is reported stale.
test.each(lookupCases)(
  'TestDecideStoredTranslation_%s_Checked_MatchesExpected',
  (_case, input, expected) => {
    expect(decideStoredTranslation(input)).toEqual(expected);
  },
);

// TR-26: a checkpoint resumes only on a matching provider, model and source fingerprint.
test.each(resumeCases)(
  'TestDecideCheckpointResume_%s_Checked_MatchesExpected',
  (_case, input, expected) => {
    expect(decideCheckpointResume(input)).toBe(expected);
  },
);
