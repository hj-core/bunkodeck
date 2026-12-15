import { expect, test } from 'vitest';
import type { Checkpoint, ModelChoice, StoredTranslation } from '@/domain/types';
import type {
  CheckpointResumeDecisionInput,
  StoredTranslationDecision,
  StoredTranslationDecisionInput,
} from './lookup';
import { decideCheckpointResume, decideStoredTranslation } from './lookup';

const record: StoredTranslation = {
  version: 2,
  workId: '101',
  episodeId: '202',
  sourceFingerprint: 'a1b2c3d4e5f60718',
  paragraphs: [{ id: '202:0', text: '訳文' }],
  translatedBy: { provider: 'openai', model: 'm1' },
  updatedAtMs: 1000,
};

const checkpoint: Checkpoint = record;

const activeModel: ModelChoice = { provider: 'openai', model: 'm1' };

const lookupCases: Array<[string, StoredTranslationDecisionInput, StoredTranslationDecision]> = [
  ['NullRecord', { record: null, catalogTimeMs: 2000 }, { kind: 'miss' }],
  ['NullCatalogTime', { record, catalogTimeMs: null }, { kind: 'hit', record, stale: false }],
  ['NewerCatalog', { record, catalogTimeMs: 1001 }, { kind: 'hit', record, stale: true }],
  ['EqualCatalogTime', { record, catalogTimeMs: 1000 }, { kind: 'hit', record, stale: false }],
  ['OlderCatalogTime', { record, catalogTimeMs: 999 }, { kind: 'hit', record, stale: false }],
];

const resumeCases: Array<[string, CheckpointResumeDecisionInput, Checkpoint | null]> = [
  ['MatchingModelAndOlderCatalog', { checkpoint, activeModel, catalogTimeMs: 999 }, checkpoint],
  ['MatchingModelAndEqualCatalog', { checkpoint, activeModel, catalogTimeMs: 1000 }, checkpoint],
  ['NullCatalogTime', { checkpoint, activeModel, catalogTimeMs: null }, checkpoint],
  ['NullCheckpoint', { checkpoint: null, activeModel, catalogTimeMs: 999 }, null],
  ['NullModel', { checkpoint, activeModel: null, catalogTimeMs: 999 }, null],
  [
    'ProviderMismatch',
    { checkpoint, activeModel: { provider: 'anthropic', model: 'm1' }, catalogTimeMs: 999 },
    null,
  ],
  [
    'ModelMismatch',
    { checkpoint, activeModel: { provider: 'openai', model: 'm2' }, catalogTimeMs: 999 },
    null,
  ],
  ['NewerCatalog', { checkpoint, activeModel, catalogTimeMs: 1001 }, null],
];

// TR-28: the record is returned for its episode, and a newer catalog is reported stale.
test.each(lookupCases)(
  'TestDecideStoredTranslation_%s_Checked_MatchesExpected',
  (_case, input, expected) => {
    expect(decideStoredTranslation(input)).toEqual(expected);
  },
);

// TR-26: a checkpoint resumes only on a matching provider and model with an older or equal catalog.
test.each(resumeCases)(
  'TestDecideCheckpointResume_%s_Checked_MatchesExpected',
  (_case, input, expected) => {
    expect(decideCheckpointResume(input)).toBe(expected);
  },
);
