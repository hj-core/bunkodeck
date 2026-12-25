import { type CatalogStore, catalogRecordKey } from '@/domain/catalog';
import { type Failure, StorageError } from '@/domain/failure';
import { type KeyId, keyIdOf, type ModelChoice } from '@/domain/provider';
import {
  DEFAULT_SETTINGS,
  type KeyHint,
  keyHintRecordKey,
  SETTINGS_KEY,
  type SettingsStore,
} from '@/domain/settings';
import { type Episode, type EpisodeStore, episodeRecordKey } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { decideStoredTranslation } from '@/pipeline/lookup';

/** Subscribes to changes of stored keys and returns an unsubscribe function. */
export type WatchStorage = (keys: string[], listener: () => void) => () => void;

/** Whether a storage change touches one of the watched keys (TR-24). */
export function touchesWatchedKey(keys: string[], changed: string[]): boolean {
  return changed.some((key) => keys.includes(key));
}

/** What the cached context reads and reports. */
export interface ContextDeps {
  episode: Episode;
  settings: SettingsStore;
  catalogs: CatalogStore;
  episodes: EpisodeStore;
  /** Sends one request to the service worker. */
  send: (request: WorkerRequest) => Promise<WorkerReply>;
  /** Subscribes to storage changes; the entrypoint wires it to the browser. */
  watch?: WatchStorage;
  /** Whether a run is in flight. */
  isRunning: () => boolean;
  /** Records or clears the context's failure (TR-54). */
  reportFailure: (failure: Failure | null) => void;
  /** Records the stored-translation decision of the session state. */
  reportStored: (hasStoredTranslation: boolean, stale: boolean) => void;
}

/** The cached context of one episode tab and its storage watch. */
export interface SessionContext {
  /** The per-tab model, read once from the settings default. */
  activeModel(): Promise<ModelChoice | null>;
  /** The default style, read at each run (FR-CAT-06). */
  defaultStyle(): Promise<string | null>;
  /** Whether a key is saved for the active provider. */
  keyPresent(): boolean;
  /** The name of the work's catalog, or null. */
  catalogName(): string | null;
  /** Re-reads the cached context in call order, then realigns the watch. */
  refreshContext(): Promise<void>;
  /** The settled refresh and watch queues, so a snapshot reads the latest watched state. */
  settled(): Promise<void>;
  /** Re-reads the stored decision, reporting any failure like refreshContext (TR-54). */
  syncStale(): Promise<void>;
  /** Sets the tab's model without a settings read. */
  setModel(model: ModelChoice): void;
}

/**
 * Creates the cached context of one episode: the per-tab model, the key
 * presence, the catalog name and the stored decision, kept current by the
 * storage watch.
 */
export function createSessionContext({
  episode,
  settings: settingsStore,
  catalogs,
  episodes,
  send,
  watch,
  isRunning,
  reportFailure,
  reportStored,
}: ContextDeps): SessionContext {
  let modelReadOnce: Promise<ModelChoice | null> | undefined;
  let keyPresent = false;
  let catalogName: string | null = null;
  /** The key identity whose hint is watched; null when none is. */
  let watchedKeyId: KeyId | null = null;
  /** Whether the storage subscription has been set up, which the first sync always does. */
  let watchBound = false;
  let unwatch: (() => void) | undefined;
  let refreshQueue: Promise<void> = Promise.resolve();
  let watchQueue: Promise<void> = Promise.resolve();

  /** The per-tab model, read once from the settings default. */
  function activeModel(): Promise<ModelChoice | null> {
    if (modelReadOnce === undefined) {
      const request = settingsStore.read().then(
        (settings) => {
          const model = settings?.activeModel ?? null;
          // A null is not cached: a key or model saved later must reach an open tab.
          if (model === null && modelReadOnce === request) {
            modelReadOnce = undefined;
          }
          return model;
        },
        (error: unknown) => {
          // A failed read is retried on the next call.
          if (modelReadOnce === request) {
            modelReadOnce = undefined;
          }
          throw error;
        },
      );
      modelReadOnce = request;
    }
    return modelReadOnce;
  }

  /**
   * The default style, read at each run so a change reaches the next
   * translation: the shipped text for no record, a failed read or a null field
   * (FR-CAT-06).
   */
  function defaultStyle(): Promise<string | null> {
    return settingsStore.read().then(
      (settings) => (settings ?? DEFAULT_SETTINGS).defaultStyle,
      () => DEFAULT_SETTINGS.defaultStyle,
    );
  }

  /**
   * Keeps the storage subscription on the records the session caches: the
   * settings, the work's catalog, the episode record and, when a provider is
   * known, its key hint.
   */
  function syncWatch(keyId: KeyId | null): void {
    if (watchBound && watchedKeyId === keyId) {
      return;
    }
    watchedKeyId = keyId;
    watchBound = true;
    unwatch?.();
    unwatch = undefined;
    if (watch === undefined) {
      return;
    }
    const keys = [
      SETTINGS_KEY,
      catalogRecordKey(episode.site, episode.workId),
      episodeRecordKey({
        kind: 'translation',
        site: episode.site,
        workId: episode.workId,
        episodeId: episode.episodeId,
      }),
    ];
    if (keyId !== null) {
      keys.push(keyHintRecordKey(keyId));
    }
    unwatch = watch(keys, () => {
      watchQueue = watchQueue
        .catch(() => undefined)
        .then(async () => {
          await refreshContext().catch(() => undefined);
          await syncStale().catch(() => undefined);
        });
    });
  }

  /**
   * Reads the key hint through the worker, which heals a corrupt one. Records a
   * failure instead of reading a full key here (TR-24).
   */
  async function readHint(keyId: KeyId): Promise<KeyHint | null> {
    const reply = await send({ type: 'readKeyHint', keyId });
    if (reply.type === 'keyHint') {
      return reply.hint;
    }
    if (reply.type === 'failure') {
      reportFailure(reply.failure);
    }
    return null;
  }

  /** Re-reads the cached context in call order, then realigns the watch. */
  function refreshContext(): Promise<void> {
    const next = refreshQueue
      .catch(() => undefined)
      .then(async () => {
        // Clears only the context's line, never the run's (TR-54).
        if (!isRunning()) {
          reportFailure(null);
        }
        let active: ModelChoice | null = null;
        try {
          try {
            active = await activeModel();
          } catch (error) {
            if (error instanceof StorageError) {
              reportFailure({ concept: 'settings', cause: error.failure });
              return;
            }
            throw error;
          }
          const keyId = active === null ? null : keyIdOf(active.provider);
          const hint = keyId === null ? null : await readHint(keyId);
          keyPresent = hint?.present ?? false;
          try {
            catalogName = (await catalogs.read(episode.site, episode.workId))?.name ?? null;
          } catch (error) {
            if (error instanceof StorageError) {
              reportFailure({
                concept: 'catalog',
                subject: { site: episode.site, workId: episode.workId },
                cause: error.failure,
              });
              return;
            }
            throw error;
          }
        } finally {
          // The catalog watch binds even when the settings or catalog read fails (TR-24).
          syncWatch(active === null ? null : keyIdOf(active.provider));
        }
      });
    refreshQueue = next.catch(() => undefined);
    return next;
  }

  /** Re-reads the stored decision, reporting a failure like refreshContext (TR-54). */
  async function syncStale(): Promise<void> {
    const key = episodeRecordKey({
      kind: 'translation',
      site: episode.site,
      workId: episode.workId,
      episodeId: episode.episodeId,
    });
    try {
      const record = await episodes.readTranslation(key);
      const decision = decideStoredTranslation({
        storedTranslation: record,
        currentSourceFingerprint: episode.sourceFingerprint,
      });
      reportStored(decision.kind === 'hit', decision.kind === 'hit' && decision.stale);
    } catch (error) {
      if (error instanceof StorageError) {
        reportFailure({ concept: 'episode-record', cause: error.failure });
      } else {
        throw error;
      }
    }
  }

  /** Sets the tab's model and realigns the context without a settings read. */
  function setModel(model: ModelChoice): void {
    modelReadOnce = Promise.resolve(model);
    void refreshContext().catch(() => undefined);
  }

  return {
    activeModel,
    defaultStyle,
    keyPresent: () => keyPresent,
    catalogName: () => catalogName,
    refreshContext,
    async settled() {
      await refreshQueue;
      await watchQueue;
    },
    syncStale,
    setModel,
  };
}
