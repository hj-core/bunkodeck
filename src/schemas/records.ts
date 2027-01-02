import { CATALOG_RECORD_VERSION, type Catalog, type TermPair } from '@/domain/catalog';
import { ISSUE_CODE_PARAM, issueCode, issueText } from '@/domain/failure';
import { KEY_IDS, type ModelChoice, PROVIDER_IDS, type TranslatedItem } from '@/domain/provider';
import {
  isValidKeyHint,
  KEY_HINT_RECORD_VERSION,
  type KeyHint,
  SETTINGS_RECORD_VERSION,
  type Settings,
  VIEW_MODES,
} from '@/domain/settings';
import type { SiteId } from '@/domain/site';
import { SITE_IDS } from '@/domain/site';
import { isRecordKeyPart, RECORD_KEY_PART_PATTERN } from '@/domain/storage';
import { isBlankText, isContainer, textOf } from '@/domain/text';
import {
  type Checkpoint,
  EPISODE_RECORD_VERSION,
  type StoredTranslation,
} from '@/domain/translation';
import { z } from './zod';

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

/** A supported API-key identity. */
export const KeyIdSchema = z.enum(KEY_IDS);

/** A supported novel site. */
export const SiteSchema = z.enum(SITE_IDS);

/** A record-key component: non-empty and free of the `:` separator. */
export const IdentifierSchema = z.string().min(1).regex(RECORD_KEY_PART_PATTERN);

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

/**
 * The catalog record without its time, which a salvage handles separately: the
 * time is metadata and never marks a field (TR-121, TR-51, TR-70).
 */
const CatalogSalvageSchema = CatalogRecordSchema.omit({ updatedAtMs: true });

/** What a salvage needs: the identity the record must name, or null to take it from the record, and the time to write when the record's time is invalid. */
export interface CatalogSalvageOptions {
  readonly identity: { readonly site: SiteId; readonly workId: string } | null;
  readonly fallbackTime: number;
  /** The root name of an issue whose path is empty. */
  readonly root?: string;
}

/** A catalog read from an untrusted value with its issues, or the issues that make it unreadable (TR-121, TR-51, TR-70). */
export type CatalogSalvage =
  | { readonly kind: 'salvaged'; readonly catalog: Catalog; readonly issues: string[] }
  | { readonly kind: 'unreadable'; readonly issues: string[] };

/** Reads the value at one path of a raw record. */
function valueAt(root: unknown, path: PropertyKey[]): unknown {
  let current: unknown = root;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) {
      return undefined;
    }
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

/**
 * Whether an issue makes a record unreadable: its identity, its term
 * structure, or a container where text belongs. A scalar leaf is repairable.
 */
function isFatalIssue(raw: Record<string, unknown>, issue: z.core.$ZodIssue): boolean {
  const [head, index, at] = issue.path;
  if (head === 'version' || head === 'site' || head === 'workId') {
    return true;
  }
  if (head === 'terms' && index !== undefined && at !== undefined) {
    return isContainer(valueAt(raw, issue.path));
  }
  if (head === 'terms') {
    return true;
  }
  return isContainer(valueAt(raw, issue.path));
}

/** A stored time, or the fallback when it is missing or invalid. */
function salvageTime(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
}

/**
 * Salvages a catalog from an untrusted value (TR-121, TR-51, TR-70): null when it is no
 * record, its catalog and issues when it can be held as one, or the issues that
 * make it unreadable. A given identity must match the record, and the fallback
 * time replaces a missing or invalid one.
 */
export function salvageCatalogRecord(
  value: unknown,
  options: CatalogSalvageOptions,
): CatalogSalvage | null {
  if (!isContainer(value) || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const parsed = CatalogSalvageSchema.safeParse(raw);
  const issues = parsed.success
    ? []
    : parsed.error.issues.map((issue) =>
        issueText({ path: issue.path, code: issueCode(issue) }, options.root ?? ''),
      );
  const identity = options.identity;
  const mismatch =
    identity !== null &&
    (raw.site !== identity.site ||
      raw.workId !== identity.workId ||
      !isRecordKeyPart(identity.workId));
  if (
    mismatch ||
    (!parsed.success && parsed.error.issues.some((issue) => isFatalIssue(raw, issue)))
  ) {
    return { kind: 'unreadable', issues };
  }
  const terms = Array.isArray(raw.terms) ? (raw.terms as unknown[]) : [];
  return {
    kind: 'salvaged',
    catalog: {
      version: CATALOG_RECORD_VERSION,
      site: identity?.site ?? (raw.site as SiteId),
      workId: identity?.workId ?? (raw.workId as string),
      name: textOf(raw.name),
      style: raw.style === null ? null : textOf(raw.style),
      terms: terms.map((entry) => {
        const pair = entry as unknown[];
        return [textOf(pair[0]), textOf(pair[1])] as TermPair;
      }),
      notes: raw.notes === null ? null : textOf(raw.notes),
      updatedAtMs: salvageTime(raw.updatedAtMs, options.fallbackTime),
    },
    issues,
  };
}

/** Validates one translated item. */
export const TranslatedItemSchema: z.ZodType<TranslatedItem> = z.object({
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
  episodeTitle: z.string(),
  paragraphs: z.array(TranslatedItemSchema),
  sourceFingerprint: z.string().min(1).nullable(),
  updatedAtMs: TimestampSchema,
});

/**
 * The frozen version 4 episode record before the body IDs and section
 * fingerprint changed (TR-26, TR-122).
 */
export const StoredTranslationSchemaV4 = z.object({
  version: z.literal(4),
  site: SiteSchema,
  workId: IdentifierSchema,
  episodeId: IdentifierSchema,
  translatedBy: ModelChoiceSchema,
  episodeTitle: z.string(),
  paragraphs: z.array(TranslatedItemSchema),
  sourceFingerprint: z.string().min(1).nullable(),
  updatedAtMs: TimestampSchema,
});

/**
 * The frozen version 3 episode record before the translated title existed
 * (TR-26, TR-122).
 */
export const StoredTranslationSchemaV3 = z.object({
  version: z.literal(3),
  site: SiteSchema,
  workId: IdentifierSchema,
  episodeId: IdentifierSchema,
  translatedBy: ModelChoiceSchema,
  paragraphs: z.array(TranslatedItemSchema),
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
