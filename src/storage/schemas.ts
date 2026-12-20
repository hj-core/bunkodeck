import { z } from 'zod';
import type { Catalog, TermPair } from '@/domain/catalog';
import { type ModelChoice, PROVIDER_IDS } from '@/domain/provider';
import type { KeyHint, Settings } from '@/domain/settings';
import { SITE_IDS } from '@/domain/site';
import type { StoredTranslation, TranslatedParagraph } from '@/domain/translation';

/** An epoch-millisecond time. */
export const TimestampSchema = z.number().int().nonnegative();

/** The schema version of the settings record. */
const SettingsVersionSchema = z.literal(2);

/** The schema version of the catalog record. */
const CatalogVersionSchema = z.literal(3);

/** The schema version of the episode records: the translation and the checkpoint. */
const EpisodeVersionSchema = z.literal(3);

/** The schema version of the key-hint record. */
const KeyHintVersionSchema = z.literal(1);

/** A supported provider. */
const ProviderSchema = z.enum(PROVIDER_IDS);

/** A supported novel site. */
export const SiteSchema = z.enum(SITE_IDS);

/** A key component: non-empty and free of the `:` separator. */
const IdentifierSchema = z
  .string()
  .min(1)
  .regex(/^[^:]+$/);

/** Validates a provider and model pair. */
const ModelChoiceSchema: z.ZodType<ModelChoice> = z.object({
  provider: ProviderSchema,
  model: z.string().min(1),
});

/** Validates a term pair as its source and target. */
export const TermPairSchema: z.ZodType<TermPair> = z.tuple([z.string().min(1), z.string().min(1)]);

/** Validates the record stored under the `settings` key. */
export const SettingsSchema: z.ZodType<Settings> = z.object({
  version: SettingsVersionSchema,
  view: z.enum(['bilingual', 'translation', 'original']),
  activeModel: ModelChoiceSchema.nullable(),
  defaultStyle: z.string().min(1).nullable(),
});

/** The catalog structure, before its type annotation. */
export const CatalogShape = z.object({
  version: CatalogVersionSchema,
  site: SiteSchema,
  workId: IdentifierSchema,
  name: z.string().min(1),
  style: z.string().min(1).nullable(),
  terms: z.array(TermPairSchema),
  notes: z.string().min(1).nullable(),
  updatedAtMs: TimestampSchema,
});

/** Validates the catalog of one novel. */
export const CatalogSchema: z.ZodType<Catalog> = CatalogShape;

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
  sourceFingerprint: z.string().min(1).nullable(),
  paragraphs: z.array(TranslatedParagraphSchema),
  translatedBy: ModelChoiceSchema,
  updatedAtMs: TimestampSchema,
});

/** Validates a checkpoint, which has the stored-translation shape. */
export const CheckpointSchema: z.ZodType<StoredTranslation> = StoredTranslationSchema;

/** Validates the non-secret summary of a saved API key. */
export const KeyHintSchema: z.ZodType<KeyHint> = z
  .object({
    version: KeyHintVersionSchema,
    present: z.boolean(),
    last4: z.string(),
  })
  .refine((hint) => (hint.present ? hint.last4.length === 4 : hint.last4 === ''), {
    message: 'last4 holds exactly 4 characters when a key is present, and is empty otherwise',
  });
