import type { CatalogStore } from '@/domain/catalog';
import type { SettingsStore, ViewMode } from '@/domain/settings';
import { StorageError, type StorageFailure } from '@/domain/storage';
import {
  type Episode,
  type EpisodeStore,
  type ExportFormat,
  episodeRecordKey,
  type TranslationErrorCode,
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
import type { InPageTranslation } from './in-page';
import { injectStored, type RunView } from './run';
import { createSessionContext, type WatchStorage } from './session-context';
import { createSessionRunner } from './session-run';

export type { WatchStorage };

/** The stores a session reads and writes. */
export interface SessionStores {
  settings: SettingsStore;
  catalogs: CatalogStore;
  episodes: EpisodeStore;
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

/** The part of the session state that a run or the context updates. */
interface SessionProgress {
  done: number;
  total: number;
  error: SessionState['error'];
  refusedParagraphIds: string[];
  storedTranslationIsStale: boolean;
  /** The shown storage failure: the run's last failure (TR-44). */
  runStorageError: StorageFailure | null;
}

/** The download name of an episode export: its site, work and episode IDs, sanitized. */
function episodeFileName(episode: Episode, format: ExportFormat): string {
  const base = `episode-${episode.site}-${episode.workId}-${episode.episodeId}`;
  return `${base.replace(/[^A-Za-z0-9._-]/g, '_')}.${format === 'html' ? 'html' : 'md'}`;
}

/**
 * Creates the in-page wiring of one episode: it owns the popup record, routes
 * the popup's requests to the run, and composes the cached context and the run.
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
  let view: ViewMode = initialView;
  let lastBadgeState: BadgeState | null = null;
  let hasStoredTranslation = false;
  /** The context's last storage failure; the run's is in the progress (TR-44). */
  let lastContextStorageError: StorageFailure | null = null;
  const progress: SessionProgress = {
    done: 0,
    total: episode.paragraphs.length,
    error: null,
    refusedParagraphIds: [],
    storedTranslationIsStale: false,
    runStorageError: null,
  };

  /** Sets the toolbar badge for this tab, once per state. */
  function setBadge(state: BadgeState): void {
    if (lastBadgeState === state) {
      return;
    }
    lastBadgeState = state;
    send({ type: 'setBadge', state }).catch(() => undefined);
  }

  /** Shows the badge of the current state: running wins, then stale, then idle (TR-45). */
  function syncBadge(): void {
    setBadge(runner.isRunning() ? 'running' : progress.storedTranslationIsStale ? 'stale' : 'idle');
  }

  /** Records or clears the context's storage failure (TR-44). */
  function reportContextStorageError(failure: StorageFailure | null): void {
    lastContextStorageError = failure;
  }

  /** Records a storage failure the run reported (TR-44). */
  function reportRunStorageError(failure: StorageFailure): void {
    progress.runStorageError = failure;
  }

  /** Records the stored-translation decision of the popup record and its badge. */
  function reportStored(hasStored: boolean, stale: boolean): void {
    hasStoredTranslation = hasStored;
    progress.storedTranslationIsStale = stale;
    syncBadge();
  }

  /** Clears the progress and failure of the previous run. */
  function resetRun(): void {
    progress.error = null;
    progress.refusedParagraphIds.length = 0;
    progress.runStorageError = null;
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
      syncBadge();
    },
    showError: (code) => {
      progress.error = code;
    },
    showStorageError: (failure) => {
      reportRunStorageError(failure);
    },
  };

  const context = createSessionContext({
    episode,
    settings: stores.settings,
    catalogs: stores.catalogs,
    episodes: stores.episodes,
    send,
    watch,
    isRunning: () => runner.isRunning(),
    reportStorageError: reportContextStorageError,
    reportStored,
  });

  const runner = createSessionRunner({
    episode,
    catalogs: stores.catalogs,
    episodes: stores.episodes,
    send,
    view: runView,
    activeModel: () => context.activeModel(),
    keyPresent: () => context.keyPresent(),
    refreshContext: () => context.refreshContext(),
    defaultStyle: () => context.defaultStyle(),
    syncStale: () => context.syncStale(),
    syncBadge,
    reportStorageError: reportRunStorageError,
    reportContextError: reportContextStorageError,
    reportError: (code: TranslationErrorCode) => {
      progress.error = code;
    },
    resetRun,
    now,
  });

  /** The state the popup reads, served from the cached records. */
  async function snapshot(): Promise<SessionState> {
    await context.settled();
    // A corrupt settings record falls back to no model; the context keeps its failure.
    const active = await context.activeModel().catch(() => null);
    return {
      site: episode.site,
      workId: episode.workId,
      running: runner.isRunning(),
      done: progress.done,
      total: progress.total,
      error: progress.error,
      refusedParagraphIds: [...progress.refusedParagraphIds],
      hasStoredTranslation,
      storedTranslationIsStale: progress.storedTranslationIsStale,
      view,
      activeModel: active,
      keyPresent: context.keyPresent(),
      catalogName: context.catalogName(),
      runStorageError: progress.runStorageError,
      contextStorageError: lastContextStorageError,
    };
  }

  return {
    initialView,
    attach(next) {
      inPage = next;
      inPage.setView(view);
      void context.refreshContext().catch(() => undefined);
    },
    async load() {
      try {
        const decision = await injectStored(episode, { episodes: stores.episodes, view: runView });
        reportStored(decision.kind === 'hit', decision.kind === 'hit' && decision.stale);
      } catch (error) {
        if (!(error instanceof StorageError)) {
          throw error;
        }
        reportContextStorageError(error.failure);
      }
      syncBadge();
    },
    async handle(message) {
      const parsed = SessionRequestSchema.safeParse(message);
      if (!parsed.success) {
        return undefined;
      }
      const request: SessionRequest = parsed.data;
      switch (request.type) {
        case 'startRun':
          void runner.startRun('run');
          return { type: 'ack' };
        case 'stopRun':
          runner.stop();
          return { type: 'ack' };
        case 'refreshRun':
          void runner.startRun('refresh');
          return { type: 'ack' };
        case 'setView':
          view = request.view;
          inPage?.setView(view);
          return { type: 'ack' };
        case 'setModel':
          context.setModel(request.model);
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
