import { z } from 'zod';
import { CATALOG_RECORD_VERSION, type Catalog, type TermPair } from '@/domain/catalog';
import { type ModelChoice, PROVIDER_IDS } from '@/domain/provider';
import {
  isValidKeyHint,
  KEY_HINT_RECORD_VERSION,
  type KeyHint,
  SETTINGS_RECORD_VERSION,
  type Settings,
  VIEW_MODES,
} from '@/domain/settings';
import { SITE_IDS } from '@/domain/site';
import { ISSUE_CODE_PARAM, RECORD_KEY_PART_PATTERN } from '@/domain/storage';
import { isBlankText } from '@/domain/text';
import {
  type Checkpoint,
  EPISODE_RECORD_VERSION,
  type StoredTranslation,
  type TranslatedParagraph,
} from '@/domain/translation';

/** An epoch-millisecond time. */
export const TimestampSchema = z.number().int().nonnegative();

/** The schema version of the settings record. */
const SettingsVersionSchema = z.literal(SETTINGS_RECORD_VERSION);

/** The schema version of the catalog record. */
const CatalogVersionSchema = z.literal(CATALOG_RECORD_VERSION);

/** The schema version of the episode records: the translation and the checkpoint. */
const EpisodeVersionSchema = z.literal(EPISODE_RECORD_VERSION);

/** The schema version of the key-hint record. */
const KeyHintVersionSchema = z.literal(KEY_HINT_RECORD_VERSION);

/** A supported provider. */
export const ProviderSchema = z.enum(PROVIDER_IDS);

/** A supported novel site. */
export const SiteSchema = z.enum(SITE_IDS);

/** A key component: non-empty and free of the `:` separator. */
const IdentifierSchema = z.string().min(1).regex(RECORD_KEY_PART_PATTERN);

/** Validates a provider and model pair. */
export const ModelChoiceSchema: z.ZodType<ModelChoice> = z.object({
  provider: ProviderSchema,
  model: z.string().min(1),
});

/**
 * A text that is not blank after trimming, the rule `isCatalogValid` applies.
 * The issue keeps Zod's `custom` code and names `blank` in its params (TR-44).
 */
export const NonBlankTextSchema = z.string().superRefine((text, ctx) => {
  if (isBlankText(text)) {
    ctx.addIssue({
      code: 'custom',
      params: { [ISSUE_CODE_PARAM]: 'blank' },
      message: 'text must not be blank',
    });
  }
});

/** Validates a term pair as its source and target. */
export const TermPairSchema: z.ZodType<TermPair> = z.tuple([
  NonBlankTextSchema,
  NonBlankTextSchema,
]);

/** Validates the record stored under the `settings` key. */
export const SettingsSchema: z.ZodType<Settings> = z.object({
  version: SettingsVersionSchema,
  view: z.enum(VIEW_MODES),
  activeModel: ModelChoiceSchema.nullable(),
  defaultStyle: z.string().min(1).nullable(),
});

/** The catalog record structure, before its type annotation. */
export const CatalogRecordSchema = z.object({
  version: CatalogVersionSchema,
  site: SiteSchema,
  workId: IdentifierSchema,
  name: NonBlankTextSchema,
  style: NonBlankTextSchema.nullable(),
  terms: z.array(TermPairSchema),
  notes: NonBlankTextSchema.nullable(),
  updatedAtMs: TimestampSchema,
});

/** Validates the catalog of one novel. */
export const CatalogSchema: z.ZodType<Catalog> = CatalogRecordSchema;

/** Validates one translated paragraph. */
export const TranslatedParagraphSchema: z.ZodType<TranslatedParagraph> = z.object({
  id: z.string().min(1),
  text: z.string(),
});

/** Validates a completed translation of one episode. */
export const StoredTranslationSchema: z.ZodType<StoredTranslation> = z.object({
  version: EpisodeVersionSchema,
  site: SiteSchema,
  workId: IdentifierSchema,
  episodeId: IdentifierSchema,
  translatedBy: ModelChoiceSchema,
  paragraphs: z.array(TranslatedParagraphSchema),
  sourceFingerprint: z.string().min(1).nullable(),
  updatedAtMs: TimestampSchema,
});

/** Validates a checkpoint, which has the stored-translation shape. */
export const CheckpointSchema: z.ZodType<Checkpoint> = StoredTranslationSchema;

/** Validates the non-secret summary of a saved API key. */
export const KeyHintSchema: z.ZodType<KeyHint> = z
  .object({
    version: KeyHintVersionSchema,
    present: z.boolean(),
    last4: z.string(),
  })
  .refine(isValidKeyHint, {
    message: 'last4 holds exactly 4 characters when a key is present, and is empty otherwise',
  });
