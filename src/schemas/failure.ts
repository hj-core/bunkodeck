import {
  type Failure,
  KEY_PROVIDER_ERROR_CODES,
  type KeyProviderErrorCode,
  MODEL_LIST_PROVIDER_ERROR_CODES,
  type ModelListProviderErrorCode,
  PROVIDER_ERROR_CODES,
  type ProviderErrorCode,
  type ProviderFailure,
  STORAGE_ERROR_CODES,
  type StorageErrorCode,
  type StorageFailure,
} from '@/domain/failure';
import { IdentifierSchema, KeyIdSchema, ProviderSchema, SiteSchema } from './records';
import { z } from './zod';

/** Validates a provider failure code. */
export const ProviderErrorCodeSchema: z.ZodType<ProviderErrorCode> = z.enum(PROVIDER_ERROR_CODES);

/** Validates a key provider failure code. */
const KeyProviderErrorCodeSchema: z.ZodType<KeyProviderErrorCode> =
  z.enum(KEY_PROVIDER_ERROR_CODES);

/** Validates a model-list provider failure code. */
const ModelListProviderErrorCodeSchema: z.ZodType<ModelListProviderErrorCode> = z.enum(
  MODEL_LIST_PROVIDER_ERROR_CODES,
);

/** Validates a storage failure code. */
const StorageErrorCodeSchema: z.ZodType<StorageErrorCode> = z.enum(STORAGE_ERROR_CODES);

/** The retry delay of a provider failure, in milliseconds. */
const RetryAfterMsSchema = z.number().nonnegative();

/** Validates a key provider failure cause. */
const KeyProviderFailureSchema: z.ZodType<ProviderFailure<KeyProviderErrorCode>> = z.object({
  source: z.literal('provider'),
  code: KeyProviderErrorCodeSchema,
  retryAfterMs: RetryAfterMsSchema.optional(),
});

/** Validates a model-list provider failure cause. */
const ModelListProviderFailureSchema: z.ZodType<ProviderFailure<ModelListProviderErrorCode>> =
  z.object({
    source: z.literal('provider'),
    code: ModelListProviderErrorCodeSchema,
    retryAfterMs: RetryAfterMsSchema.optional(),
  });

/** Validates a translation provider failure cause. */
const TranslationProviderFailureSchema: z.ZodType<ProviderFailure> = z.object({
  source: z.literal('provider'),
  code: ProviderErrorCodeSchema,
  retryAfterMs: RetryAfterMsSchema.optional(),
});

/** Validates a storage failure cause. */
export const StorageFailureSchema: z.ZodType<StorageFailure> = z.object({
  source: z.literal('storage'),
  code: StorageErrorCodeSchema,
  recordKey: z.string().min(1),
  detail: z.string().nullable(),
});

/** Validates a catalog subject. */
const CatalogSubjectSchema = z.object({
  site: SiteSchema,
  workId: IdentifierSchema,
});

/** Validates the provider subject. */
const ProviderSubjectSchema = z.object({ provider: ProviderSchema });

/** Validates the key subject. */
const KeySubjectSchema = z.object({ keyId: KeyIdSchema });

/** Validates one concept failure (TR-53). */
export const FailureSchema: z.ZodType<Failure> = z.discriminatedUnion('concept', [
  z.object({
    concept: z.literal('key'),
    subject: KeySubjectSchema,
    cause: z.union([KeyProviderFailureSchema, StorageFailureSchema]),
  }),
  z.object({
    concept: z.literal('model-list'),
    subject: ProviderSubjectSchema,
    cause: z.union([ModelListProviderFailureSchema, StorageFailureSchema]),
  }),
  z.object({
    concept: z.literal('translation'),
    cause: z.union([TranslationProviderFailureSchema, StorageFailureSchema]),
  }),
  z.object({
    concept: z.literal('catalog'),
    subject: CatalogSubjectSchema.optional(),
    cause: StorageFailureSchema,
  }),
  z.object({ concept: z.literal('settings'), cause: StorageFailureSchema }),
  z.object({ concept: z.literal('episode-record'), cause: StorageFailureSchema }),
  z.object({ concept: z.literal('storage'), cause: StorageFailureSchema }),
]);
