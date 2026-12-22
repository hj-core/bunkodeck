import { z } from 'zod';
import type { CatalogRepair } from '@/domain/catalog';
import type { ProviderMessage } from '@/domain/provider';
import { API_KEY_MIN_LENGTH, VIEW_MODES } from '@/domain/settings';
import { STORAGE_ERROR_CODES, type StorageFailure } from '@/domain/storage';
import {
  EXPORT_FORMATS,
  TRANSLATION_ERROR_CODES,
  type TranslationErrorCode,
} from '@/domain/translation';
import {
  CatalogRecordSchema,
  CatalogSchema,
  KeyHintSchema,
  ModelChoiceSchema,
  ProviderSchema,
  SettingsSchema,
  SiteSchema,
  TimestampSchema,
  TranslatedParagraphSchema,
} from '@/schemas/records';

/** One message of a provider conversation. */
export const ProviderMessageSchema: z.ZodType<ProviderMessage> = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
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

/** The failure codes a storage error reply can carry. */
export const StorageErrorCodeSchema = z.enum(STORAGE_ERROR_CODES);

export const StorageFailureSchema: z.ZodType<StorageFailure> = z.object({
  code: StorageErrorCodeSchema,
  recordKey: z.string().min(1),
  detail: z.string().nullable(),
});

export const StorageErrorReplySchema = z.object({
  type: z.literal('storageError'),
  failure: StorageFailureSchema,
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
  key: z.string().min(API_KEY_MIN_LENGTH),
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
  site: SiteSchema,
  workId: z.string().min(1),
});

export const ReadCatalogReplySchema = z.object({
  type: z.literal('catalog'),
  catalog: CatalogSchema.nullable(),
});

export const SalvageCatalogRequestSchema = z.object({
  type: z.literal('salvageCatalog'),
  site: SiteSchema,
  workId: z.string().min(1),
});

/** A catalog repair: the draft, with invalid text allowed, and its issue paths. */
export const CatalogRepairSchema: z.ZodType<CatalogRepair> = z.object({
  catalog: CatalogRecordSchema.extend({
    name: z.string(),
    style: z.string().nullable(),
    terms: z.array(z.tuple([z.string(), z.string()])),
    notes: z.string().nullable(),
  }),
  issues: z.array(z.string()),
});

export const SalvageCatalogReplySchema = z.object({
  type: z.literal('salvagedCatalog'),
  repair: CatalogRepairSchema.nullable(),
});

export const ReadCatalogRawRequestSchema = z.object({
  type: z.literal('readCatalogRaw'),
  site: SiteSchema,
  workId: z.string().min(1),
});

export const ReadCatalogRawReplySchema = z.object({
  type: z.literal('rawCatalog'),
  text: z.string().nullable(),
});

export const ListCatalogsRequestSchema = z.object({ type: z.literal('listCatalogs') });

export const ListCatalogsReplySchema = z.object({
  type: z.literal('catalogs'),
  catalogs: z.array(CatalogSchema),
});

export const SaveCatalogRequestSchema = z.object({
  type: z.literal('saveCatalog'),
  catalog: CatalogSchema,
});

export const DeleteCatalogRequestSchema = z.object({
  type: z.literal('deleteCatalog'),
  site: SiteSchema,
  workId: z.string().min(1),
});

export const ClearTranslationsRequestSchema = z.object({
  type: z.literal('clearTranslations'),
  cutoffMs: TimestampSchema.optional(),
});

export const ReadStorageUsageRequestSchema = z.object({ type: z.literal('readStorageUsage') });

export const ReadStorageUsageReplySchema = z.object({
  type: z.literal('storageUsage'),
  usedBytes: z.number().nonnegative(),
  allowedBytes: z.number().positive(),
});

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

/** The badge states of the toolbar icon (TR-45). */
export const BadgeStateSchema = z.enum(['idle', 'running', 'stale']);

/** The badge state of the toolbar icon. */
export type BadgeState = z.infer<typeof BadgeStateSchema>;

export const SetBadgeRequestSchema = z.object({
  type: z.literal('setBadge'),
  state: BadgeStateSchema,
});

/** The reply of a matched page that is not an episode, such as a work's table of contents. */
export const PageUnsupportedReplySchema = z.object({ type: z.literal('pageUnsupported') });

/** The reply to a request that only writes. */
export const AckReplySchema = z.object({ type: z.literal('ack') });

/** Every request the extension sends, in TR-06's order. */
export const WorkerRequestSchema = z.discriminatedUnion('type', [
  TranslateBatchRequestSchema,
  CancelRequestSchema,
  ReadSettingsRequestSchema,
  SaveSettingsRequestSchema,
  SaveKeyRequestSchema,
  DeleteKeyRequestSchema,
  ReadKeyHintRequestSchema,
  ReadCatalogRequestSchema,
  SalvageCatalogRequestSchema,
  ReadCatalogRawRequestSchema,
  ListCatalogsRequestSchema,
  SaveCatalogRequestSchema,
  DeleteCatalogRequestSchema,
  ClearTranslationsRequestSchema,
  ReadStorageUsageRequestSchema,
  ListProvidersRequestSchema,
  ListModelsRequestSchema,
  OpenOptionsRequestSchema,
  SetBadgeRequestSchema,
]);

/** Every reply the extension returns, grouped in the request order. */
export const WorkerReplySchema = z.discriminatedUnion('type', [
  TranslateBatchReplySchema,
  TranslateBatchErrorReplySchema,
  StorageErrorReplySchema,
  CancelReplySchema,
  ReadSettingsReplySchema,
  ReadKeyHintReplySchema,
  ReadCatalogReplySchema,
  SalvageCatalogReplySchema,
  ReadCatalogRawReplySchema,
  ListCatalogsReplySchema,
  ReadStorageUsageReplySchema,
  ListProvidersReplySchema,
  ListModelsReplySchema,
  AckReplySchema,
]);

/** One request. */
export type WorkerRequest = z.infer<typeof WorkerRequestSchema>;

/** One reply. */
export type WorkerReply = z.infer<typeof WorkerReplySchema>;

/** The state of the content-script session in one tab. */
export const SessionStateSchema = z.object({
  // The open episode.
  site: SiteSchema,
  workId: z.string().min(1),
  // The run.
  running: z.boolean(),
  /** The translated paragraph count. */
  done: z.number().int().nonnegative(),
  /** The episode paragraph count. */
  total: z.number().int().nonnegative(),
  error: TranslationErrorCodeSchema.nullable(),
  refusedParagraphIds: z.array(z.string().min(1)),
  // The stored translation of the episode.
  hasStoredTranslation: z.boolean(),
  storedTranslationIsStale: z.boolean(),
  // The tab.
  view: z.enum(VIEW_MODES),
  activeModel: ModelChoiceSchema.nullable(),
  keyPresent: z.boolean(),
  catalogName: z.string().nullable(),
  // The run's last storage failure.
  runStorageError: StorageFailureSchema.nullable(),
  // The context's last read failure.
  contextStorageError: StorageFailureSchema.nullable(),
});

/** The state of the content-script session in one tab. */
export type SessionState = z.infer<typeof SessionStateSchema>;

export const StartRunRequestSchema = z.object({ type: z.literal('startRun') });
export const StopRunRequestSchema = z.object({ type: z.literal('stopRun') });
export const RefreshRunRequestSchema = z.object({ type: z.literal('refreshRun') });
export const SetViewRequestSchema = z.object({
  type: z.literal('setView'),
  view: z.enum(VIEW_MODES),
});
export const SetModelRequestSchema = z.object({
  type: z.literal('setModel'),
  model: ModelChoiceSchema,
});
export const ExportEpisodeRequestSchema = z.object({
  type: z.literal('exportEpisode'),
  format: z.enum(EXPORT_FORMATS),
});
export const ReadSessionStateRequestSchema = z.object({ type: z.literal('readSessionState') });
export const SessionStateReplySchema = z.object({
  type: z.literal('sessionState'),
  state: SessionStateSchema,
});

/** An exported file: its download name and its text. */
export const ExportFileSchema = z.object({ name: z.string().min(1), text: z.string() });

/** The export reply: the file, or null when no stored translation exists. */
export const ExportEpisodeReplySchema = z.object({
  type: z.literal('export'),
  file: ExportFileSchema.nullable(),
});

/** Every request to the content script. */
export const SessionRequestSchema = z.discriminatedUnion('type', [
  StartRunRequestSchema,
  StopRunRequestSchema,
  RefreshRunRequestSchema,
  SetViewRequestSchema,
  SetModelRequestSchema,
  ExportEpisodeRequestSchema,
  ReadSessionStateRequestSchema,
]);

/** The reply to a session request. */
export const SessionReplySchema = z.discriminatedUnion('type', [
  AckReplySchema,
  PageUnsupportedReplySchema,
  SessionStateReplySchema,
  ExportEpisodeReplySchema,
  StorageErrorReplySchema,
]);

/** One request to the content script. */
export type SessionRequest = z.infer<typeof SessionRequestSchema>;

/** One reply from the content script. */
export type SessionReply = z.infer<typeof SessionReplySchema>;
