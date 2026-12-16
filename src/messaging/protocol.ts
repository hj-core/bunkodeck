import { z } from 'zod';
import { TRANSLATION_ERROR_CODES, type TranslationErrorCode } from '@/domain/errors';
import type { ProviderMessage } from '@/domain/ports';
import type { ModelChoice } from '@/domain/types';
import { PROVIDER_IDS } from '@/domain/types';
import {
  CatalogSchema,
  KeyHintSchema,
  SettingsSchema,
  StoredTranslationSchema,
  TranslatedParagraphSchema,
} from '@/storage/schemas';

/** A supported provider. */
const ProviderSchema = z.enum(PROVIDER_IDS);

/** One message of a provider conversation. */
export const ProviderMessageSchema: z.ZodType<ProviderMessage> = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});

/** The provider and model a request uses. */
export const ModelChoiceSchema: z.ZodType<ModelChoice> = z.object({
  provider: ProviderSchema,
  model: z.string().min(1),
});

/** The failure codes a batch reply can carry. */
export const TranslationErrorCodeSchema: z.ZodType<TranslationErrorCode> =
  z.enum(TRANSLATION_ERROR_CODES);

export const TranslateBatchRequestSchema = z.object({
  type: z.literal('translateBatch'),
  requestId: z.string().min(1),
  model: ModelChoiceSchema,
  messages: z.array(ProviderMessageSchema).min(1),
});

export const TranslateBatchReplySchema = z.object({
  type: z.literal('batch'),
  requestId: z.string().min(1),
  translations: z.array(TranslatedParagraphSchema),
});

export const TranslateBatchErrorReplySchema = z.object({
  type: z.literal('batchError'),
  requestId: z.string().min(1),
  code: TranslationErrorCodeSchema,
  message: z.string().min(1),
});

export const CancelRequestSchema = z.object({
  type: z.literal('cancel'),
  requestId: z.string().min(1),
});

export const CancelReplySchema = z.object({
  type: z.literal('cancelled'),
  requestId: z.string().min(1),
});

export const ReadSettingsRequestSchema = z.object({ type: z.literal('readSettings') });

export const ReadSettingsReplySchema = z.object({
  type: z.literal('settings'),
  settings: SettingsSchema.nullable(),
});

export const SaveSettingsRequestSchema = z.object({
  type: z.literal('saveSettings'),
  settings: SettingsSchema,
});

export const SaveKeyRequestSchema = z.object({
  type: z.literal('saveKey'),
  provider: ProviderSchema,
  key: z.string().min(4),
});

export const DeleteKeyRequestSchema = z.object({
  type: z.literal('deleteKey'),
  provider: ProviderSchema,
});

export const ReadKeyHintRequestSchema = z.object({
  type: z.literal('readKeyHint'),
  provider: ProviderSchema,
});

export const ReadKeyHintReplySchema = z.object({
  type: z.literal('keyHint'),
  hint: KeyHintSchema,
});

export const ReadCatalogRequestSchema = z.object({
  type: z.literal('readCatalog'),
  workId: z.string().min(1),
});

export const ReadCatalogReplySchema = z.object({
  type: z.literal('catalog'),
  catalog: CatalogSchema.nullable(),
});

export const SaveCatalogRequestSchema = z.object({
  type: z.literal('saveCatalog'),
  catalog: CatalogSchema,
});

export const DeleteCatalogRequestSchema = z.object({
  type: z.literal('deleteCatalog'),
  workId: z.string().min(1),
});

export const ReadTranslationsRequestSchema = z.object({ type: z.literal('readTranslations') });

export const ReadTranslationsReplySchema = z.object({
  type: z.literal('translations'),
  translations: z.array(StoredTranslationSchema),
});

export const ClearTranslationsRequestSchema = z.object({ type: z.literal('clearTranslations') });

export const ListProvidersRequestSchema = z.object({ type: z.literal('listProviders') });

export const ListProvidersReplySchema = z.object({
  type: z.literal('providers'),
  providers: z.array(ProviderSchema),
});

export const ListModelsRequestSchema = z.object({
  type: z.literal('listModels'),
  provider: ProviderSchema,
});

export const ListModelsReplySchema = z.object({
  type: z.literal('models'),
  models: z.array(z.string().min(1)),
});

/** A request that opens the options page from a context that cannot. */
export const OpenOptionsRequestSchema = z.object({ type: z.literal('openOptions') });

/** The reply to a request that only writes. */
export const AckReplySchema = z.object({ type: z.literal('ack') });

/** Every request the extension sends, in TR-06's order. */
export const RequestSchema = z.discriminatedUnion('type', [
  TranslateBatchRequestSchema,
  CancelRequestSchema,
  ReadSettingsRequestSchema,
  SaveSettingsRequestSchema,
  SaveKeyRequestSchema,
  DeleteKeyRequestSchema,
  ReadKeyHintRequestSchema,
  ReadCatalogRequestSchema,
  SaveCatalogRequestSchema,
  DeleteCatalogRequestSchema,
  ReadTranslationsRequestSchema,
  ClearTranslationsRequestSchema,
  ListProvidersRequestSchema,
  ListModelsRequestSchema,
  OpenOptionsRequestSchema,
]);

/** Every reply the extension returns, grouped in the request order. */
export const ReplySchema = z.discriminatedUnion('type', [
  TranslateBatchReplySchema,
  TranslateBatchErrorReplySchema,
  CancelReplySchema,
  ReadSettingsReplySchema,
  ReadKeyHintReplySchema,
  ReadCatalogReplySchema,
  ReadTranslationsReplySchema,
  ListProvidersReplySchema,
  ListModelsReplySchema,
  AckReplySchema,
]);

/** One request. */
export type Request = z.infer<typeof RequestSchema>;

/** One reply. */
export type Reply = z.infer<typeof ReplySchema>;
