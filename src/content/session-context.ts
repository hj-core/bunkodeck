import { type CatalogStore, catalogRecordKey } from '@/domain/catalog';
import { type Failure, StorageError } from '@/domain/failure';
import { KEY_IDS, type KeyId, keyIdOf, type ModelChoice, type ProviderId } from '@/domain/provider';
import {
  DEFAULT_SETTINGS,
  type KeyHint,
  keyHintOf,
  keyHintRecordKey,
  SETTINGS_KEY,
  type SettingsReader,
} from '@/domain/settings';
import { type Episode, type EpisodeStore, episodeRecordKey } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { decideStoredTranslation, type StoredTranslationDecision } from '@/pipeline/lookup';

/** Subscribes to changes of stored keys and returns an unsubscribe function. */
export type WatchStorage = (keys: string[], listener: (removed: string[]) => void) => () => void;

/** Whether a storage change touches one of the watched keys (TR-24, TR-67). */
export function touchesWatchedKey(keys: string[], changed: string[]): boolean {
  return changed.some((key) => keys.includes(key));
}

/** The nullable provider/model selection of one tab (TR-21). */
export interface TabSelection {
  readonly selectedProvider: ProviderId | null;
  readonly activeModel: ModelChoice | null;
}

/** What the cached context reads and reports. */
export interface ContextDeps {
  episode: Episode;
  settings: SettingsReader;
  catalogs: CatalogStore;
  episodes: EpisodeStore;
  /** Sends one request to the service worker. */
  send: (request: WorkerRequest) => Promise<WorkerReply>;
  /** Subscribes to storage changes; the entrypoint wires it to the browser. */
  watch?: WatchStorage;
  /** Whether a run is in flight. */
  isRunning: () => boolean;
  /** Whether a stored translation currently exists for the episode. */
  hasStoredTranslation: () => boolean;
  /** Records or clears the context's failure (TR-54). */
  reportFailure: (failure: Failure | null) => void;
  /** Records the stored-translation decision when the episode record changed. */
  reportStored: (decision: StoredTranslationDecision) => void;
}

/** The cached context of one episode tab and its storage watch. */
export interface SessionContext {
  /** The per-tab nullable selection, seeded once from the settings default (TR-21, TR-61). */
  selection(): Promise<TabSelection>;
  /** The active model of the selection, or null. */
  activeModel(): Promise<ModelChoice | null>;
  /** The default style, read at each run (FR-CAT-06, FR-CAT-09, FR-CAT-15). */
  defaultStyle(): Promise<string | null>;
  /** The current key presence and hint of every key identity (TR-24, TR-67). */
  keyHints(): Record<KeyId, KeyHint>;
  /** The name of the work's catalog, or null. */
  catalogName(): string | null;
  /** Re-reads the cached context in call order, then realigns the watch. */
  refreshContext(): Promise<void>;
  /** The settled refresh and watch queues, so a snapshot reads the latest watched state. */
  settled(): Promise<void>;
  /** Re-reads the stored decision, reporting any failure like refreshContext (TR-54); returns undefined on a non-corrupt storage failure. */
  syncStale(): Promise<StoredTranslationDecision | undefined>;
  /** Sets the tab's nullable selection without a settings read (TR-21). */
  setSelection(selection: TabSelection): void;
}

/** The absent hint of every key identity. */
function absentKeyHints(): Record<KeyId, KeyHint> {
  return { opencode: keyHintOf(null), gemini: keyHintOf(null), vercel: keyHintOf(null) };
}

/** The cleared selection state; it is cached so a clear persists for the tab (TR-21). */
const EMPTY_SELECTION: TabSelection = { selectedProvider: null, activeModel: null };

/** Whether the tab selection is still unseeded or explicitly set, including cleared (TR-21). */
type SelectionState =
  { readonly kind: 'unseeded' } | { readonly kind: 'set'; readonly selection: TabSelection };

/**
 * Creates the cached context of one episode: the per-tab selection, the key
 * hints, the catalog name and the stored decision, kept current by the storage
 * watch.
 */
export function createSessionContext({
  episode,
  settings: settingsStore,
  catalogs,
  episodes,
  send,
  watch,
  isRunning,
  hasStoredTranslation,
  reportFailure,
  reportStored,
}: ContextDeps): SessionContext {
  let selectionState: SelectionState = { kind: 'unseeded' };
  let selectionRequest: Promise<TabSelection> | undefined;
  let keyHints: Record<KeyId, KeyHint> = absentKeyHints();
  let catalogName: string | null = null;
  /** Whether the storage subscription has been set up, which the first sync always does. */
  let watchBound = false;
  /** The single serialized queue for context refreshes and watch work. */
  let queue: Promise<void> = Promise.resolve();

  /** Runs one task after the queued work, returning that task's result. */
  function enqueue(task: () => Promise<void>): Promise<void> {
    const next = queue.catch(() => undefined).then(task);
    queue = next.catch(() => undefined);
    return next;
  }

  /** The current cached selection, or null while the tab selection is still unseeded. */
  function liveSelection(): TabSelection | null {
    return selectionState.kind === 'set' ? selectionState.selection : null;
  }

  /** The per-tab selection, read once from the settings default when non-null. */
  function selection(): Promise<TabSelection> {
    if (selectionState.kind === 'set') {
      return Promise.resolve(selectionState.selection);
    }
    if (selectionRequest !== undefined) {
      return selectionRequest;
    }
    const request = settingsStore.read().then(
      (settings) => {
        const model = settings?.activeModel ?? null;
        // A null default is not cached: a selection saved later can reach an open tab.
        if (model === null) {
          if (selectionRequest === request) {
            selectionRequest = undefined;
          }
          return EMPTY_SELECTION;
        }
        const seeded: TabSelection = { selectedProvider: model.provider, activeModel: model };
        if (selectionRequest === request) {
          selectionState = { kind: 'set', selection: seeded };
          selectionRequest = undefined;
        }
        return seeded;
      },
      (error: unknown) => {
        // A failed read is retried on the next call.
        if (selectionRequest === request) {
          selectionRequest = undefined;
        }
        throw error;
      },
    );
    selectionRequest = request;
    return request;
  }

  /** The active model of the selection, or null. */
  async function activeModel(): Promise<ModelChoice | null> {
    return (await selection()).activeModel;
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
   * settings, the work's catalog, the episode record and every key hint.
   */
  function syncWatch(): void {
    if (watchBound) {
      return;
    }
    watchBound = true;
    if (watch === undefined) {
      return;
    }
    const translationKey = episodeRecordKey({
      kind: 'translation',
      site: episode.site,
      workId: episode.workId,
      episodeId: episode.episodeId,
    });
    const checkpointKey = episodeRecordKey({
      kind: 'checkpoint',
      site: episode.site,
      workId: episode.workId,
      episodeId: episode.episodeId,
    });
    const recordKeys = [translationKey, checkpointKey];
    const keys = [
      SETTINGS_KEY,
      catalogRecordKey(episode.site, episode.workId),
      ...recordKeys,
      ...KEY_IDS.map((keyId) => keyHintRecordKey(keyId)),
    ];
    watch(keys, (removed) => {
      const observedRunning = isRunning();
      void enqueue(async () => {
        await refreshWork().catch(() => undefined);
        if (observedRunning) {
          return;
        }
        if (removed.includes(translationKey)) {
          reportStored({ kind: 'miss' });
          return;
        }
        if (removed.includes(checkpointKey) && !hasStoredTranslation()) {
          reportStored({ kind: 'miss' });
        }
      }).catch(() => undefined);
    });
  }

  /**
   * Reads one key hint through the worker, which heals a corrupt one. Records a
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

  /** Re-reads the cached context, then realigns the watch. */
  async function refreshWork(): Promise<void> {
    // Clears only the context's line, never the run's (TR-54).
    if (!isRunning()) {
      reportFailure(null);
    }
    try {
      let current = await selection();
      const hints = absentKeyHints();
      for (const keyId of KEY_IDS) {
        const hint = await readHint(keyId);
        if (hint === null) {
          // A failed hint read keeps the last known hint and never clears the selection.
          hints[keyId] = keyHints[keyId];
        } else {
          hints[keyId] = hint;
          // Key deletion clears a selection whose provider belongs to that key (TR-132, FR-KEY-17, TR-62).
          const live = liveSelection() ?? current;
          if (
            hint.present !== true &&
            live.selectedProvider !== null &&
            keyIdOf(live.selectedProvider) === keyId
          ) {
            current = EMPTY_SELECTION;
            selectionState = { kind: 'set', selection: EMPTY_SELECTION };
            selectionRequest = undefined;
          }
        }
      }
      keyHints = hints;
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
    } catch (error) {
      if (error instanceof StorageError) {
        reportFailure({ concept: 'settings', cause: error.failure });
        return;
      }
      throw error;
    } finally {
      // The watch binds even when the settings or catalog read fails (TR-24).
      syncWatch();
    }
  }

  /** Re-reads the cached context in call order, then realigns the watch. */
  function refreshContext(): Promise<void> {
    return enqueue(refreshWork);
  }

  /** Re-reads the stored decision, reporting a failure like refreshContext (TR-54); returns undefined on a non-corrupt storage failure. */
  async function syncStale(): Promise<StoredTranslationDecision | undefined> {
    const key = episodeRecordKey({
      kind: 'translation',
      site: episode.site,
      workId: episode.workId,
      episodeId: episode.episodeId,
    });
    try {
      const record = await episodes.readTranslation(key);
      return decideStoredTranslation({
        storedTranslation: record,
        currentSourceFingerprint: episode.sourceFingerprint,
      });
    } catch (error) {
      if (error instanceof StorageError) {
        reportFailure({ concept: 'episode-record', cause: error.failure });
        return error.code === 'corrupt' ? { kind: 'corrupt' } : undefined;
      }
      throw error;
    }
  }

  /** Sets the nullable selection and realigns the context without a settings read. */
  function setSelection(next: TabSelection): void {
    selectionState = {
      kind: 'set',
      selection: {
        selectedProvider: next.selectedProvider,
        activeModel: next.activeModel,
      },
    };
    selectionRequest = undefined;
    void refreshContext().catch(() => undefined);
  }

  return {
    selection,
    activeModel,
    defaultStyle,
    keyHints: () => ({ ...keyHints }),
    catalogName: () => catalogName,
    refreshContext,
    async settled() {
      for (;;) {
        const pending = queue;
        await pending;
        if (pending === queue) {
          break;
        }
      }
    },
    syncStale,
    setSelection,
  };
}
