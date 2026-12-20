import type {
  Catalog,
  Checkpoint,
  Episode,
  KeyHint,
  ProviderId,
  Settings,
  SiteId,
  StoredTranslation,
  TranslatedParagraph,
} from './types';

/** Reads one supported novel site into the domain model. */
export interface SiteAdapter {
  match(url: string): boolean;
  parse(document: Document): Episode;
}

/** One message of a provider conversation. */
export interface ProviderMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** One provider request: the model, the conversation and an optional abort signal. */
export interface ProviderRequest {
  model: string;
  messages: ProviderMessage[];
  signal?: AbortSignal;
}

/** A provider reply carrying one entry per translated paragraph. */
export interface ProviderReply {
  translations: TranslatedParagraph[];
}

/**
 * One provider adapter: it translates a conversation and lists the models it
 * offers.
 */
export interface Provider {
  translate(request: ProviderRequest): Promise<ProviderReply>;
  /** Lists the models this provider offers. */
  listModels(): Promise<string[]>;
}

/**
 * Reads and writes settings, writes and deletes API keys, and reads the key hint.
 * Only the service worker's storage implementation reads a full key; this port exposes the hint.
 * @throws {StorageError} when the storage operation fails.
 */
export interface SettingsStore {
  /** Returns the stored settings, or null when none are stored. */
  read(): Promise<Settings | null>;
  write(settings: Settings): Promise<void>;
  writeKey(provider: ProviderId, key: string): Promise<void>;
  deleteKey(provider: ProviderId): Promise<void>;
  readKeyHint(provider: ProviderId): Promise<KeyHint>;
  /** Derives the hint from the key record and writes it back, best effort; the worker only. */
  healKeyHint(provider: ProviderId): Promise<KeyHint>;
}

/** A catalog opened for repair: the editable draft and the paths that failed. */
export interface CatalogRepair {
  catalog: Catalog;
  /** The sanitized issue paths, never a stored value. */
  issues: string[];
}

/**
 * Reads, writes and deletes the catalog of each novel.
 * @throws {StorageError} when the storage operation fails.
 */
export interface CatalogStore {
  read(site: SiteId, workId: string): Promise<Catalog | null>;
  /** Reads a catalog that failed its schema for repair, or null when it is not trustworthy. */
  readForRepair(site: SiteId, workId: string): Promise<CatalogRepair | null>;
  /** Reads one catalog's stored value unchanged, or undefined when the record is absent. */
  readRaw(site: SiteId, workId: string): Promise<unknown>;
  list(): Promise<Catalog[]>;
  write(catalog: Catalog): Promise<void>;
  delete(site: SiteId, workId: string): Promise<void>;
}

/**
 * Reads, writes, deletes and clears stored translations and checkpoints.
 * @throws {StorageError} when the storage operation fails.
 */
export interface EpisodeStore {
  readTranslation(key: string): Promise<StoredTranslation | null>;
  writeTranslation(record: StoredTranslation): Promise<void>;
  readCheckpoint(key: string): Promise<Checkpoint | null>;
  writeCheckpoint(record: Checkpoint): Promise<void>;
  deleteCheckpoint(key: string): Promise<void>;
  /** Removes every stored translation and checkpoint, or those older than the cutoff. */
  clear(cutoff?: number): Promise<void>;
}

/** The local storage usage in bytes. */
export interface StorageUsage {
  usedBytes: number;
  allowedBytes: number;
}

/** Reads the local storage usage for the storage section (TR-49). */
export interface StorageUsageStore {
  read(): Promise<StorageUsage>;
}
