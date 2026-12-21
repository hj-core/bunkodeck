import { type CatalogStore, catalogRecordKey } from '@/domain/catalog';
import type { ModelChoice, ProviderId } from '@/domain/provider';
import {
  DEFAULT_SETTINGS,
  type KeyHint,
  keyHintRecordKey,
  type SettingsStore,
  type ViewMode,
} from '@/domain/settings';
import { StorageError, type StorageFailure } from '@/domain/storage';
import {
  type Episode,
  type EpisodeStore,
  type ExportFormat,
  episodeRecordKey,
} from '@/domain/translation';
import { exportEpisode } from '@/export/episode-file';
import type {
  BadgeState,
  SessionReply,
  SessionRequest,
  SessionState,
  WorkerReply,
  WorkerRequest,
} from '@/messaging/protocol';
import { SessionRequestSchema } from '@/messaging/protocol';
import { decideStoredTranslation } from '@/pipeline/lookup';
import { sourceFingerprint } from '@/pipeline/source-fingerprint';
import type { InPageTranslation } from './in-page';
import { injectStored, type RunMode, type RunView, runEpisode } from './run';

/** The stores a session reads and writes. */
export interface SessionStores {
  settings: SettingsStore;
  catalogs: CatalogStore;
  episodes: EpisodeStore;
}

/** Subscribes to changes of stored keys and returns an unsubscribe function. */
export type WatchStorage = (keys: string[], listener: () => void) => () => void;

/** Whether a storage change touches one of the watched keys (TR-24). */
export function touchesWatchedKey(keys: string[], changed: string[]): boolean {
  return changed.some((key) => keys.includes(key));
}

/** The download name of an episode export: its site, work and episode IDs, sanitized. */
function episodeFileName(episode: Episode, format: ExportFormat): string {
  const base = `episode-${episode.site}-${episode.workId}-${episode.episodeId}`;
  return `${base.replace(/[^A-Za-z0-9._-]/g, '_')}.${format === 'html' ? 'html' : 'md'}`;
}

/** What one episode tab needs. */
export interface SessionOptions {
  episode: Episode;
  stores: SessionStores;
  /** Sends one request to the service worker. */
  send: (request: WorkerRequest) => Promise<WorkerReply>;
  /** The view the in-page translation starts in. */
  initialView: ViewMode;
  /** The page URL, written in an export. */
  url: string;
  /** Subscribes to storage changes; the entrypoint wires it to the browser. */
  watch?: WatchStorage;
  /** The epoch-millisecond clock. */
  now?: () => number;
}

/** The in-page wiring of one episode tab. */
export interface Session {
  readonly initialView: ViewMode;
  /** Binds the mounted in-page translation. */
  attach(inPage: InPageTranslation): void;
  /** Injects a stored translation on load and sets the badge. */
  load(): Promise<void>;
  /** Answers one popup message, or returns undefined when it is not one. */
  handle(message: unknown): Promise<SessionReply | undefined>;
}

/** The part of the session state that a run updates. */
interface SessionProgress {
  done: number;
  total: number;
  error: SessionState['error'];
  refusedParagraphIds: string[];
  storedTranslationIsStale: boolean;
  storageError: StorageFailure | null;
}

/**
 * Creates the in-page wiring of one episode: it owns the per-tab model, runs the
 * episode on the popup's requests, and keeps the state the popup reads.
 */
export function createSession({
  episode,
  stores,
  send,
  initialView,
  url,
  watch,
  now = Date.now,
}: SessionOptions): Session {
  let inPage: InPageTranslation | null = null;
  let running: AbortController | null = null;
  let view: ViewMode = initialView;
  let modelReadOnce: Promise<ModelChoice | null> | undefined;
  let lastBadgeState: BadgeState | null = null;
  let keyPresent = false;
  let catalogName: string | null = null;
  /** The provider whose key hint is watched; null when none is. */
  let watchedProvider: ProviderId | null = null;
  /** Whether the storage subscription has been set up, which the first sync always does. */
  let watchBound = false;
  let unwatch: (() => void) | undefined;
  let refreshQueue: Promise<void> = Promise.resolve();
  let hasStoredTranslation = false;
  const progress: SessionProgress = {
    done: 0,
    total: episode.paragraphs.length,
    error: null,
    refusedParagraphIds: [],
    storedTranslationIsStale: false,
    storageError: null,
  };

  /** The per-tab model, read once from the settings default. */
  function activeModel(): Promise<ModelChoice | null> {
    modelReadOnce ??= stores.settings.read().then((settings) => settings?.activeModel ?? null);
    return modelReadOnce;
  }

  /**
   * The default style, read at each run so a change reaches the next
   * translation: the shipped text for no record, and null for a null field
   * (FR-CAT-06).
   */
  function defaultStyle(): Promise<string | null> {
    return stores.settings.read().then((settings) => (settings ?? DEFAULT_SETTINGS).defaultStyle);
  }

  /**
   * Keeps the storage subscription on the records the session caches: the
   * work's catalog and, when a provider is known, its key hint.
   */
  function syncWatch(provider: ProviderId | null): void {
    if (watchBound && watchedProvider === provider) {
      return;
    }
    watchedProvider = provider;
    watchBound = true;
    unwatch?.();
    unwatch = undefined;
    if (watch === undefined) {
      return;
    }
    const keys = [
      catalogRecordKey(episode.site, episode.workId),
      episodeRecordKey({
        kind: 'translation',
        site: episode.site,
        workId: episode.workId,
        episodeId: episode.episodeId,
      }),
    ];
    if (provider !== null) {
      keys.push(keyHintRecordKey(provider));
    }
    unwatch = watch(keys, () => {
      void refreshContext().catch(() => undefined);
      void syncStale().catch((error: unknown) => {
        if (error instanceof StorageError) {
          progress.storageError = error.failure;
        }
      });
    });
  }

  /**
   * Reads the key hint through the worker, which heals a corrupt one. Records a
   * storage failure instead of reading a full key here (TR-24).
   */
  async function readHint(provider: ProviderId): Promise<KeyHint | null> {
    const reply = await send({ type: 'readKeyHint', provider });
    if (reply.type === 'keyHint') {
      return reply.hint;
    }
    if (reply.type === 'storageError') {
      progress.storageError = reply.failure;
    }
    return null;
  }

  /** Re-reads the cached context in call order, then realigns the watch. */
  function refreshContext(): Promise<void> {
    const next = refreshQueue
      .catch(() => undefined)
      .then(async () => {
        // A post-run refresh must not clear the failure the run just reported.
        if (running === null) {
          progress.storageError = null;
        }
        try {
          const active = await activeModel();
          const hint = active === null ? null : await readHint(active.provider);
          keyPresent = hint?.present ?? false;
          catalogName = (await stores.catalogs.read(episode.site, episode.workId))?.name ?? null;
          syncWatch(active?.provider ?? null);
        } catch (error) {
          if (error instanceof StorageError) {
            progress.storageError = error.failure;
            return;
          }
          throw error;
        }
      });
    refreshQueue = next.catch(() => undefined);
    return next;
  }

  /** Re-reads the stored decision, so the stale state and the badge stay current. */
  async function syncStale(): Promise<void> {
    const key = episodeRecordKey({
      kind: 'translation',
      site: episode.site,
      workId: episode.workId,
      episodeId: episode.episodeId,
    });
    const record = await stores.episodes.readTranslation(key);
    const decision = decideStoredTranslation({
      storedTranslation: record,
      currentSourceFingerprint: sourceFingerprint(episode),
    });
    hasStoredTranslation = decision.kind === 'hit';
    progress.storedTranslationIsStale = decision.kind === 'hit' && decision.stale;
  }

  /** Sets the toolbar badge for this tab, once per state. */
  function setBadge(state: BadgeState): void {
    if (lastBadgeState === state) {
      return;
    }
    lastBadgeState = state;
    send({ type: 'setBadge', state }).catch(() => undefined);
  }

  const runView: RunView = {
    showParagraph: (translation) => inPage?.showParagraph(translation),
    showRefused: (id) => {
      progress.refusedParagraphIds.push(id);
      inPage?.showRefused(id);
    },
    showProgress: (done, total) => {
      progress.done = done;
      progress.total = total;
    },
    showStale: () => {
      progress.storedTranslationIsStale = true;
      setBadge('stale');
    },
    showError: (code) => {
      progress.error = code;
    },
    showStorageError: (failure) => {
      progress.storageError = failure;
    },
  };

  /** Finishes a run: the stored decision, the context, the badge, and the cleared running state. */
  async function finishRun(): Promise<void> {
    try {
      await syncStale().catch((error: unknown) => {
        if (error instanceof StorageError) {
          progress.storageError = error.failure;
        }
      });
      await refreshContext().catch(() => undefined);
      setBadge(progress.storedTranslationIsStale ? 'stale' : 'idle');
    } finally {
      running = null;
    }
  }

  /** Runs the episode, or asks for a key first (TR-38). */
  async function startRun(mode: RunMode): Promise<void> {
    if (running !== null) {
      return;
    }
    const controller = new AbortController();
    running = controller;
    progress.error = null;
    progress.refusedParagraphIds.length = 0;
    progress.storageError = null;
    try {
      await refreshContext();
      const active = await activeModel();
      if (active === null || !keyPresent) {
        await send({ type: 'openOptions' });
        return;
      }
      setBadge('running');
      await runEpisode(episode, {
        catalogs: stores.catalogs,
        episodes: stores.episodes,
        send,
        activeModel: active,
        defaultStyle: await defaultStyle(),
        view: runView,
        now,
        signal: controller.signal,
        mode,
      });
    } catch (error) {
      if (error instanceof StorageError) {
        progress.storageError = error.failure;
      } else {
        progress.error = 'provider';
      }
    } finally {
      await finishRun();
    }
  }

  /** The state the popup reads, served from the cached records. */
  async function snapshot(): Promise<SessionState> {
    await refreshQueue;
    // A corrupt settings record falls back to no model; refreshContext keeps its failure.
    const active = await activeModel().catch(() => null);
    return {
      site: episode.site,
      workId: episode.workId,
      running: running !== null,
      done: progress.done,
      total: progress.total,
      error: progress.error,
      refusedParagraphIds: [...progress.refusedParagraphIds],
      hasStoredTranslation,
      storedTranslationIsStale: progress.storedTranslationIsStale,
      view,
      activeModel: active,
      keyPresent,
      catalogName,
      storageError: progress.storageError,
    };
  }

  return {
    initialView,
    attach(next) {
      inPage = next;
      inPage.setView(view);
      void refreshContext().catch(() => undefined);
    },
    async load() {
      try {
        const decision = await injectStored(episode, { episodes: stores.episodes, view: runView });
        hasStoredTranslation = decision.kind === 'hit';
        progress.storedTranslationIsStale = decision.kind === 'hit' && decision.stale;
      } catch (error) {
        if (!(error instanceof StorageError)) {
          throw error;
        }
        progress.storageError = error.failure;
      }
      setBadge(progress.storedTranslationIsStale ? 'stale' : 'idle');
    },
    async handle(message) {
      const parsed = SessionRequestSchema.safeParse(message);
      if (!parsed.success) {
        return undefined;
      }
      const request: SessionRequest = parsed.data;
      switch (request.type) {
        case 'startRun':
          void startRun('run');
          return { type: 'ack' };
        case 'stopRun':
          running?.abort();
          return { type: 'ack' };
        case 'refreshRun':
          void startRun('refresh');
          return { type: 'ack' };
        case 'setView':
          view = request.view;
          inPage?.setView(view);
          return { type: 'ack' };
        case 'setModel':
          modelReadOnce = Promise.resolve(request.model);
          void refreshContext().catch(() => undefined);
          return { type: 'ack' };
        case 'exportEpisode': {
          const key = episodeRecordKey({
            kind: 'translation',
            site: episode.site,
            workId: episode.workId,
            episodeId: episode.episodeId,
          });
          try {
            const record = await stores.episodes.readTranslation(key);
            if (record === null) {
              return { type: 'export', file: null };
            }
            return {
              type: 'export',
              file: {
                name: episodeFileName(episode, request.format),
                text: exportEpisode(episode, record, request.format, url),
              },
            };
          } catch (error) {
            if (error instanceof StorageError) {
              return { type: 'storageError', failure: error.failure };
            }
            throw error;
          }
        }
        case 'readSessionState':
          return { type: 'sessionState', state: await snapshot() };
      }
    },
  };
}
