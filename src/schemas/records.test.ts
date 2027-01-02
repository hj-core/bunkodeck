import { expect, test } from 'vitest';
import {
  type CatalogSalvageOptions,
  CatalogSchema,
  CheckpointSchema,
  KeyHintSchema,
  KeyIdSchema,
  SettingsSchema,
  StoredTranslationSchema,
  StoredTranslationSchemaV3,
  StoredTranslationSchemaV4,
  salvageCatalogRecord,
  TermPairSchema,
  TranslatedItemSchema,
} from './records';

const paragraph = { id: 'e1:body:0', text: 'こんにちは' };

const settings = {
  version: 2,
  view: 'bilingual',
  activeModel: { provider: 'opencode-go', model: 'm1' },
  defaultStyle: '預設風格',
} as const;

const term = ['魔導', '魔法'];
const catalog = {
  version: 3,
  site: 'kakuyomu',
  workId: 'w1',
  name: 'テスト作品',
  style: null,
  terms: [term],
  notes: '語調冷靜',
  updatedAtMs: 1,
} as const;

const storedTranslation = {
  version: 5,
  site: 'kakuyomu',
  workId: 'w1',
  episodeId: 'e1',
  translatedBy: { provider: 'opencode-go', model: 'm1' },
  episodeTitle: '訳題',
  paragraphs: [paragraph],
  sourceFingerprint: 'a1b2c3d4e5f60718',
  updatedAtMs: 1,
} as const;

// TR-03, TR-22: a key identity schema accepts only the 3 key IDs.
test('TestKeyIDSchema_KeyIDs_Parsed_KeepsIDsAndRejectsProviders', () => {
  expect(KeyIdSchema.parse('opencode')).toBe('opencode');
  expect(KeyIdSchema.parse('gemini')).toBe('gemini');
  expect(KeyIdSchema.parse('vercel')).toBe('vercel');
  expect(KeyIdSchema.safeParse('opencode-go').success).toBe(false);
  expect(KeyIdSchema.safeParse('opencode-zen').success).toBe(false);
});

// TR-03: a term pair parses with its fields.
test('TestTermPairSchema_ValidRecord_Parsed_KeepsSource', () => {
  expect(TermPairSchema.parse(term)[0]).toBe('魔導');
});

// TR-03: a term pair without a target is rejected.
test('TestTermPairSchema_MissingTarget_Parsed_Rejected', () => {
  expect(TermPairSchema.safeParse([term[0], '']).success).toBe(false);
});

// TR-03: a term pair with a third element is rejected.
test('TestTermPairSchema_ExtraElement_Parsed_Rejected', () => {
  expect(TermPairSchema.safeParse([...term, 'x']).success).toBe(false);
});

// TR-03: a translated item parses with its ID.
test('TestTranslatedItemSchema_ValidRecord_Parsed_KeepsID', () => {
  expect(TranslatedItemSchema.parse(paragraph).id).toBe('e1:body:0');
});

// TR-03: a translated item without an ID is rejected.
test('TestTranslatedItemSchema_MissingID_Parsed_Rejected', () => {
  expect(TranslatedItemSchema.safeParse({ ...paragraph, id: '' }).success).toBe(false);
});

// TR-03: a settings record parses with its fields.
test('TestSettingsSchema_ValidRecord_Parsed_KeepsActiveModel', () => {
  expect(SettingsSchema.parse(settings).activeModel?.provider).toBe('opencode-go');
});

// TR-21: no active model parses as null.
test('TestSettingsSchema_NoActiveModel_Parsed_Kept', () => {
  expect(SettingsSchema.parse({ ...settings, activeModel: null }).activeModel).toBeNull();
});

// TR-03, FR-KEY-01: a Vercel provider and key identity parse in the settings record.
test('TestSettingsSchema_VercelActiveModel_Parsed_Kept', () => {
  expect(
    SettingsSchema.parse({
      ...settings,
      activeModel: { provider: 'vercel', model: 'openai/gpt-test' },
    }).activeModel,
  ).toEqual({ provider: 'vercel', model: 'openai/gpt-test' });
});

// TR-50: an absent default style is rejected at version 2.
test('TestSettingsSchema_NoDefaultStyle_Parsed_Rejected', () => {
  expect(SettingsSchema.safeParse({ ...settings, defaultStyle: undefined }).success).toBe(false);
});

// TR-50: a null default style parses and inherits nothing.
test('TestSettingsSchema_NullDefaultStyle_Parsed_Kept', () => {
  expect(SettingsSchema.parse({ ...settings, defaultStyle: null }).defaultStyle).toBeNull();
});

const invalidSettings: Array<[string, unknown]> = [
  ['UnknownProvider', { ...settings, activeModel: { provider: 'unknown', model: 'm1' } }],
  ['RemovedProviderOpenAI', { ...settings, activeModel: { provider: 'openai', model: 'm1' } }],
  [
    'RemovedProviderAnthropic',
    { ...settings, activeModel: { provider: 'anthropic', model: 'm1' } },
  ],
  ['EmptyModel', { ...settings, activeModel: { provider: 'opencode-go', model: '' } }],
  ['EmptyDefaultStyle', { ...settings, defaultStyle: '' }],
  ['WrongVersion', { ...settings, version: 1 }],
];

// TR-03, TR-21, TR-23, TR-50: each invalid settings case is rejected.
test.each(invalidSettings)('TestSettingsSchema_%s_Parsed_Rejected', (_case, value) => {
  expect(SettingsSchema.safeParse(value).success).toBe(false);
});

// TR-25: a catalog parses with its terms.
test('TestCatalogSchema_ValidRecord_Parsed_KeepsTerms', () => {
  expect(CatalogSchema.parse(catalog).terms).toHaveLength(1);
});

// TR-25: a term is a 2-element list, so the old object shape is rejected.
test('TestCatalogSchema_ObjectTerm_Parsed_Rejected', () => {
  const value = { ...catalog, terms: [{ source: '勇者', target: '勇者' }] };
  expect(CatalogSchema.safeParse(value).success).toBe(false);
});

const invalidCatalogs: Array<[string, unknown]> = [
  ['EmptySource', { ...catalog, terms: [['', '魔法']] }],
  ['EmptyName', { ...catalog, name: '' }],
  ['EmptyStyle', { ...catalog, style: '' }],
  ['EmptyNote', { ...catalog, notes: '' }],
  ['WhitespaceSource', { ...catalog, terms: [['   ', '魔法']] }],
  ['WhitespaceTarget', { ...catalog, terms: [['魔法', '   ']] }],
  ['WhitespaceName', { ...catalog, name: '   ' }],
  ['WhitespaceStyle', { ...catalog, style: '   ' }],
  ['WhitespaceNote', { ...catalog, notes: '   ' }],
  ['NoteIsAList', { ...catalog, notes: ['語調冷靜'] }],
  ['SeparatorInWorkID', { ...catalog, workId: 'w:1' }],
  ['MissingUpdatedAtMs', { ...catalog, updatedAtMs: undefined }],
  ['UnknownSite', { ...catalog, site: 'unknown' }],
  ['MissingSite', { ...catalog, site: undefined }],
  ['WrongVersion', { ...catalog, version: 2 }],
];

// TR-22, TR-23, TR-25: each invalid catalog case is rejected.
test.each(invalidCatalogs)('TestCatalogSchema_%s_Parsed_Rejected', (_case, value) => {
  expect(CatalogSchema.safeParse(value).success).toBe(false);
});

// TR-26: a stored translation parses without a catalog hash.
test('TestStoredTranslationSchema_UnknownCatalogHash_Parsed_Dropped', () => {
  const parsed = StoredTranslationSchema.parse({ ...storedTranslation, catalogHash: 'ignored' });
  expect(parsed.episodeId).toBe('e1');
  expect(parsed).not.toHaveProperty('catalogHash');
});

// TR-26: an unknown source fingerprint parses as null.
test('TestStoredTranslationSchema_NullFingerprint_Parsed_Kept', () => {
  const value = { ...storedTranslation, sourceFingerprint: null };
  expect(StoredTranslationSchema.parse(value).sourceFingerprint).toBeNull();
});

// TR-26, TR-92: a blank translated title parses as an empty string.
test('TestStoredTranslationSchema_EmptyEpisodeTitle_Parsed_Kept', () => {
  const value = { ...storedTranslation, episodeTitle: '' };
  expect(StoredTranslationSchema.parse(value).episodeTitle).toBe('');
});

const invalidTranslations: Array<[string, unknown]> = [
  ['SeparatorInEpisodeID', { ...storedTranslation, episodeId: 'e:1' }],
  ['MissingUpdatedAtMs', { ...storedTranslation, updatedAtMs: undefined }],
  ['MissingEpisodeTitle', { ...storedTranslation, episodeTitle: undefined }],
  ['NullEpisodeTitle', { ...storedTranslation, episodeTitle: null }],
  ['NonStringEpisodeTitle', { ...storedTranslation, episodeTitle: 42 }],
  ['NonStringFingerprint', { ...storedTranslation, sourceFingerprint: 42 }],
  ['EmptyFingerprint', { ...storedTranslation, sourceFingerprint: '' }],
  ['UnknownSite', { ...storedTranslation, site: 'unknown' }],
  ['MissingSite', { ...storedTranslation, site: undefined }],
  ['Version1', { ...storedTranslation, version: 1 }],
  ['Version2', { ...storedTranslation, version: 2 }],
  ['Version3', { ...storedTranslation, version: 3 }],
  ['Version4', { ...storedTranslation, version: 4 }],
];

// TR-22, TR-23, TR-26: each invalid stored-translation case is rejected.
test.each(invalidTranslations)('TestStoredTranslationSchema_%s_Parsed_Rejected', (_case, value) => {
  expect(StoredTranslationSchema.safeParse(value).success).toBe(false);
});

// TR-26: a checkpoint keeps its provider and model.
test('TestCheckpointSchema_ValidRecord_Parsed_KeepsProviderAndModel', () => {
  const parsed = CheckpointSchema.parse(storedTranslation);
  expect(parsed.translatedBy.provider).toBe('opencode-go');
  expect(parsed.translatedBy.model).toBe('m1');
});

// TR-26: a checkpoint without a provider is rejected.
test('TestCheckpointSchema_MissingProvider_Parsed_Rejected', () => {
  expect(
    CheckpointSchema.safeParse({ ...storedTranslation, translatedBy: { model: 'm1' } }).success,
  ).toBe(false);
});

const unreleasedVersions: Array<[string, number]> = [
  ['Version1', 1],
  ['Version2', 2],
  ['Version3', 3],
  ['Version4', 4],
];

// TR-23, TR-26: a checkpoint under a version other than the current 5 is rejected by the v5 schema.
test.each(unreleasedVersions)('TestCheckpointSchema_%s_Parsed_Rejected', (_case, version) => {
  expect(CheckpointSchema.safeParse({ ...storedTranslation, version }).success).toBe(false);
});

// TR-122: the frozen version 4 record schema parses a legacy record with its title.
test('TestStoredTranslationSchemaV4_LegacyRecord_Parsed_KeptFields', () => {
  const parsed = StoredTranslationSchemaV4.parse({ ...storedTranslation, version: 4 });
  expect(parsed.version).toBe(4);
  expect(parsed.episodeTitle).toBe('訳題');
  expect(parsed.paragraphs).toEqual([paragraph]);
});

// TR-122: the frozen version 4 record schema rejects a record without a title.
test('TestStoredTranslationSchemaV4_MissingTitle_Parsed_Rejected', () => {
  expect(
    StoredTranslationSchemaV4.safeParse({
      ...storedTranslation,
      version: 4,
      episodeTitle: undefined,
    }).success,
  ).toBe(false);
});

// TR-122: the version 3 record schema parses a legacy record without a title.
test('TestStoredTranslationSchemaV3_LegacyRecord_Parsed_KeptParagraphs', () => {
  const parsed = StoredTranslationSchemaV3.parse({
    version: 3,
    site: storedTranslation.site,
    workId: storedTranslation.workId,
    episodeId: storedTranslation.episodeId,
    translatedBy: storedTranslation.translatedBy,
    paragraphs: storedTranslation.paragraphs,
    sourceFingerprint: storedTranslation.sourceFingerprint,
    updatedAtMs: storedTranslation.updatedAtMs,
  });
  expect(parsed.version).toBe(3);
  expect(parsed.paragraphs).toEqual([paragraph]);
});

// TR-24: a hint keeps presence and the last 4 characters, whatever they are.
test('TestKeyHintSchema_PresentWithLast4_Parsed_Kept', () => {
  expect(KeyHintSchema.parse({ version: 1, present: true, last4: 'a-_b' })).toEqual({
    version: 1,
    present: true,
    last4: 'a-_b',
  });
});

// TR-24: an absent key parses with an empty suffix.
test('TestKeyHintSchema_AbsentWithEmptyLast4_Parsed_Kept', () => {
  expect(KeyHintSchema.parse({ version: 1, present: false, last4: '' })).toEqual({
    version: 1,
    present: false,
    last4: '',
  });
});

// TR-24: a longer hint is rejected.
test('TestKeyHintSchema_LongLast4_Parsed_Rejected', () => {
  expect(KeyHintSchema.safeParse({ version: 1, present: true, last4: 'abcde' }).success).toBe(
    false,
  );
});

const invalidHints: Array<[string, unknown]> = [
  ['AbsentWithLast4', { version: 1, present: false, last4: 'abcd' }],
  ['WrongVersion', { version: 2, present: true, last4: 'abcd' }],
  ['ShortPresent', { version: 1, present: true, last4: 'abc' }],
];

// TR-23, TR-24: each invalid hint case is rejected.
test.each(invalidHints)('TestKeyHintSchema_%s_Parsed_Rejected', (_case, value) => {
  expect(KeyHintSchema.safeParse(value).success).toBe(false);
});

/** One salvage's result as one comparable line. */
function salvageSummary(value: unknown, options: CatalogSalvageOptions): string {
  const result = salvageCatalogRecord(value, options);
  if (result === null) {
    return 'null';
  }
  if (result.kind === 'unreadable') {
    return ['unreadable', ...result.issues].join(' ');
  }
  return ['salvaged', String(result.catalog.updatedAtMs), ...result.issues].join(' ');
}

const salvageCases: Array<[string, unknown, CatalogSalvageOptions, string]> = [
  ['Valid', catalog, { identity: null, fallbackTime: 7 }, 'salvaged 1'],
  ['BadTime', { ...catalog, updatedAtMs: -1 }, { identity: null, fallbackTime: 7 }, 'salvaged 7'],
  [
    'BlankName',
    { ...catalog, name: ' ' },
    { identity: null, fallbackTime: 7 },
    'salvaged 1 name: blank',
  ],
  [
    'ContainerStyle',
    { ...catalog, style: {} },
    { identity: null, fallbackTime: 7 },
    'unreadable style: invalid_type',
  ],
  [
    'OtherWork',
    catalog,
    { identity: { site: 'kakuyomu', workId: 'w2' }, fallbackTime: 7 },
    'unreadable',
  ],
  ['NoObject', 42, { identity: null, fallbackTime: 7 }, 'null'],
];

// FR-STOR-04, FR-STOR-06, TR-121, TR-51, TR-70: the shared salvage keeps the time as
// metadata, repairs a scalar leaf, and splits an unreadable record from a repairable one.
test.each(salvageCases)(
  'TestSalvageCatalogRecord_%s_Read_Expected',
  (_case, value, options, expected) => {
    expect(salvageSummary(value, options)).toBe(expected);
  },
);
