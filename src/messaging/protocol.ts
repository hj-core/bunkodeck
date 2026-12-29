import type { CatalogRepair } from '@/domain/catalog';
import type { KeyId, ProviderMessage } from '@/domain/provider';
import { API_KEY_MIN_LENGTH, type KeyHint, VIEW_MODES } from '@/domain/settings';
import { EXPORT_FORMATS } from '@/domain/translation';
import { FailureSchema } from '@/schemas/failure';
import {
  CatalogRecordSchema,
  CatalogSchema,
  IdentifierSchema,
  KeyHintSchema,
  KeyIdSchema,
  ModelChoiceSchema,
  ProviderSchema,
  SettingsSchema,
  SiteSchema,
  TimestampSchema,
  TranslatedParagraphSchema,
} from '@/schemas/records';
import { z } from '@/schemas/zod';

/** One message of a provider conversation. */
const ProviderMessageSchema: z.ZodType<ProviderMessage> = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});

const TranslateBatchRequestSchema = z.object({
  type: z.literal('translateBatch'),
  requestId: z.string().min(1),
  model: ModelChoiceSchema,
  messages: z.array(ProviderMessageSchema).min(1),
});

const TranslateBatchReplySchema = z.object({
  type: z.literal('batch'),
  requestId: z.string().min(1),
  translations: z.array(TranslatedParagraphSchema),
});

/** A failed request reply: one concept failure, and the request ID for a batch request (TR-06, TR-53, TR-54, TR-87). */
const FailureReplySchema = z.object({
  type: z.literal('failure'),
  failure: FailureSchema,
  requestId: z.string().min(1).optional(),
});

const CancelRequestSchema = z.object({
  type: z.literal('cancel'),
  requestId: z.string().min(1),
});

const CancelReplySchema = z.object({
  type: z.literal('cancelled'),
  requestId: z.string().min(1),
});

const ReadSettingsRequestSchema = z.object({ type: z.literal('readSettings') });

const ReadSettingsReplySchema = z.object({
  type: z.literal('settings'),
  settings: SettingsSchema.nullable(),
});

const SaveSettingsRequestSchema = z.object({
  type: z.literal('saveSettings'),
  settings: SettingsSchema,
});

const SaveKeyRequestSchema = z.object({
  type: z.literal('saveKey'),
  keyId: KeyIdSchema,
  key: z.string().min(API_KEY_MIN_LENGTH),
});

const DeleteKeyRequestSchema = z.object({
  type: z.literal('deleteKey'),
  keyId: KeyIdSchema,
});

const ReadKeyHintRequestSchema = z.object({
  type: z.literal('readKeyHint'),
  keyId: KeyIdSchema,
});

const ReadKeyHintReplySchema = z.object({
  type: z.literal('keyHint'),
  hint: KeyHintSchema,
});

const ReadCatalogRequestSchema = z.object({
  type: z.literal('readCatalog'),
  site: SiteSchema,
  workId: IdentifierSchema,
});

const ReadCatalogReplySchema = z.object({
  type: z.literal('catalog'),
  catalog: CatalogSchema.nullable(),
});

const SalvageCatalogRequestSchema = z.object({
  type: z.literal('salvageCatalog'),
  site: SiteSchema,
  workId: IdentifierSchema,
});

/** A catalog repair: the draft, with invalid text allowed, and its issue paths. */
const CatalogRepairSchema: z.ZodType<CatalogRepair> = z.object({
  catalog: CatalogRecordSchema.extend({
    name: z.string(),
    style: z.string().nullable(),
    terms: z.array(z.tuple([z.string(), z.string()])),
    notes: z.string().nullable(),
  }),
  issues: z.array(z.string()),
});

const SalvageCatalogReplySchema = z.object({
  type: z.literal('salvagedCatalog'),
  repair: CatalogRepairSchema.nullable(),
});

const ReadCatalogRawRequestSchema = z.object({
  type: z.literal('readCatalogRaw'),
  site: SiteSchema,
  workId: IdentifierSchema,
});

const ReadCatalogRawReplySchema = z.object({
  type: z.literal('rawCatalog'),
  text: z.string().nullable(),
});

const ListCatalogsRequestSchema = z.object({ type: z.literal('listCatalogs') });

const ListCatalogsReplySchema = z.object({
  type: z.literal('catalogs'),
  catalogs: z.array(CatalogSchema),
});

const SaveCatalogRequestSchema = z.object({
  type: z.literal('saveCatalog'),
  catalog: CatalogSchema,
});

const DeleteCatalogRequestSchema = z.object({
  type: z.literal('deleteCatalog'),
  site: SiteSchema,
  workId: IdentifierSchema,
});

const ClearTranslationsRequestSchema = z.object({
  type: z.literal('clearTranslations'),
  cutoffMs: TimestampSchema.optional(),
});

const ReadStorageUsageRequestSchema = z.object({ type: z.literal('readStorageUsage') });

const ReadStorageUsageReplySchema = z.object({
  type: z.literal('storageUsage'),
  usedBytes: z.number().nonnegative(),
  allowedBytes: z.number().positive(),
});

const ListProvidersRequestSchema = z.object({ type: z.literal('listProviders') });

const ListProvidersReplySchema = z.object({
  type: z.literal('providers'),
  providers: z.array(ProviderSchema),
});

const ListModelsRequestSchema = z.object({
  type: z.literal('listModels'),
  provider: ProviderSchema,
  refresh: z.boolean().optional(),
});

const ListModelsReplySchema = z.object({
  type: z.literal('models'),
  models: z.array(z.string().min(1)),
});

/** The badge states of the toolbar icon (TR-45). */
const BadgeStateSchema = z.enum(['idle', 'running', 'stale']);

/** The badge state of the toolbar icon. */
export type BadgeState = z.infer<typeof BadgeStateSchema>;

const SetBadgeRequestSchema = z.object({
  type: z.literal('setBadge'),
  state: BadgeStateSchema,
});

/** The reply of a matched page that is not an episode, such as a work's table of contents. */
const PageUnsupportedReplySchema = z.object({ type: z.literal('pageUnsupported') });

/** The reply to a request that only writes. */
const AckReplySchema = z.object({ type: z.literal('ack') });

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
  SetBadgeRequestSchema,
]);

/** Every reply the extension returns, grouped in the request order. */
export const WorkerReplySchema = z.discriminatedUnion('type', [
  TranslateBatchReplySchema,
  FailureReplySchema,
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

/** The key presence and hint of every key identity (TR-06, TR-24). */
const KeyHintsSchema: z.ZodType<Record<KeyId, KeyHint>> = z.object({
  opencode: KeyHintSchema,
  gemini: KeyHintSchema,
  vercel: KeyHintSchema,
});

/** Whether the nullable selection is in an allowed state (TR-21). */
function isValidSelection(selection: {
  selectedProvider: string | null;
  activeModel: { provider: string } | null;
}): boolean {
  return (
    selection.activeModel === null ||
    (selection.selectedProvider !== null &&
      selection.selectedProvider === selection.activeModel.provider)
  );
}

/** The state of the content-script session in one tab. */
const SessionStateSchema = z
  .object({
    // The open episode.
    site: SiteSchema,
    workId: IdentifierSchema,
    /** The work title, or empty text when it is unavailable. */
    workTitle: z.string(),
    // The run.
    phase: z.enum(['idle', 'running', 'finishing']),
    /** The translated paragraph count. */
    done: z.number().int().nonnegative(),
    /** The episode paragraph count. */
    total: z.number().int().nonnegative(),
    refusedParagraphIds: z.array(z.string().min(1)),
    // The stored translation of the episode.
    hasStoredTranslation: z.boolean(),
    storedTranslationIsStale: z.boolean(),
    // The tab.
    view: z.enum(VIEW_MODES),
    selectedProvider: ProviderSchema.nullable(),
    activeModel: ModelChoiceSchema.nullable(),
    keyHints: KeyHintsSchema,
    catalogName: z.string().nullable(),
    // The run's and the context's last failures.
    runFailure: FailureSchema.nullable(),
    contextFailure: FailureSchema.nullable(),
  })
  .refine(isValidSelection, {
    message: 'activeModel requires a matching selectedProvider',
  });

/** The state of the content-script session in one tab. */
export type SessionState = z.infer<typeof SessionStateSchema>;

const StartRunRequestSchema = z.object({ type: z.literal('startRun') });
const StopRunRequestSchema = z.object({ type: z.literal('stopRun') });
const RefreshRunRequestSchema = z.object({ type: z.literal('refreshRun') });
const SetViewRequestSchema = z.object({
  type: z.literal('setView'),
  view: z.enum(VIEW_MODES),
});
const SetSelectionRequestSchema = z
  .object({
    type: z.literal('setSelection'),
    selectedProvider: ProviderSchema.nullable(),
    activeModel: ModelChoiceSchema.nullable(),
  })
  .refine(isValidSelection, {
    message: 'activeModel requires a matching selectedProvider',
  });
const ExportEpisodeRequestSchema = z.object({
  type: z.literal('exportEpisode'),
  format: z.enum(EXPORT_FORMATS),
});
const ReadSessionStateRequestSchema = z.object({ type: z.literal('readSessionState') });
const SessionStateReplySchema = z.object({
  type: z.literal('sessionState'),
  state: SessionStateSchema,
});

/** An exported file: its download name and its text. */
const ExportFileSchema = z.object({ name: z.string().min(1), text: z.string() });

/** The export reply: the file, or null when no stored translation exists. */
const ExportEpisodeReplySchema = z.object({
  type: z.literal('export'),
  file: ExportFileSchema.nullable(),
});

/** Every request to the content script. */
export const SessionRequestSchema = z.discriminatedUnion('type', [
  StartRunRequestSchema,
  StopRunRequestSchema,
  RefreshRunRequestSchema,
  SetViewRequestSchema,
  SetSelectionRequestSchema,
  ExportEpisodeRequestSchema,
  ReadSessionStateRequestSchema,
]);

/** The reply to a session request. */
export const SessionReplySchema = z.discriminatedUnion('type', [
  AckReplySchema,
  PageUnsupportedReplySchema,
  SessionStateReplySchema,
  ExportEpisodeReplySchema,
  FailureReplySchema,
]);

/** One request to the content script. */
export type SessionRequest = z.infer<typeof SessionRequestSchema>;

/** One reply from the content script. */
export type SessionReply = z.infer<typeof SessionReplySchema>;

/** Parses one worker request once at the message boundary (TR-03, TR-06). */
export function parseWorkerRequest(message: unknown): WorkerRequest | undefined {
  const parsed = WorkerRequestSchema.safeParse(message);
  return parsed.success ? parsed.data : undefined;
}

/** Parses one session request once at the message boundary (TR-03, TR-06). */
export function parseSessionRequest(message: unknown): SessionRequest | undefined {
  const parsed = SessionRequestSchema.safeParse(message);
  return parsed.success ? parsed.data : undefined;
}
