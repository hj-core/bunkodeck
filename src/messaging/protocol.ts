import { z } from 'zod';
import { PROVIDER_IDS } from '@/domain/types';
import {
  CatalogSchema,
  KeyHintSchema,
  SettingsSchema,
  StoredTranslationSchema,
} from '@/storage/schemas';

/** A supported provider. */
const ProviderSchema = z.enum(PROVIDER_IDS);

/** The reply to a request that only writes. */
export const AckReplySchema = z.object({ type: z.literal('ack') });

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

/** Every request the extension sends. */
export const RequestSchema = z.discriminatedUnion('type', [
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
]);

/** Every reply the extension returns. */
export const ReplySchema = z.discriminatedUnion('type', [
  AckReplySchema,
  ReadSettingsReplySchema,
  ReadKeyHintReplySchema,
  ReadCatalogReplySchema,
  ReadTranslationsReplySchema,
  ListProvidersReplySchema,
  ListModelsReplySchema,
]);

/** One request. */
export type Request = z.infer<typeof RequestSchema>;

/** One reply. */
export type Reply = z.infer<typeof ReplySchema>;
