import type { CatalogStore } from '@/domain/catalog';
import { type Failure, StorageError } from '@/domain/failure';
import { keyIdOf } from '@/domain/provider';
import type { SettingsStore, ViewMode } from '@/domain/settings';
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
import type { InPageTranslation } from './in-page';
import { injectStored, type RunMode, type RunView, runEpisode } from './run';
import { createSessionContext, type TabSelection, type WatchStorage } from './session-context';

/** The storage subscription the session accepts; re-exported for the entrypoint. */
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
  /** The run's last failure, shown in the translation section (TR-54). */
  runFailure: Failure | null;
  refusedParagraphIds: string[];
  storedTranslationIsStale: boolean;
}

/** The longest episode download name, extension included. */
const MAX_EPISODE_FILE_NAME = 120;

/** The download name of an episode export: its site, work and episode IDs, sanitized and capped. */
function episodeFileName(episode: Episode, format: ExportFormat): string {
  const prefix = `episode-${episode.site}-`;
  const suffix = `.${format === 'html' ? 'html' : 'md'}`;
  const ids = `${episode.workId}-${episode.episodeId}`.replace(/[^A-Za-z0-9._-]/g, '_');
  const room = Math.max(1, MAX_EPISODE_FILE_NAME - prefix.length - suffix.length);
  return `${prefix}${ids.slice(0, room)}${suffix}`;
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
  /** The context's last failure; the run's is in the progress (TR-54). */
  let lastContextFailure: Failure | null = null;
  /** The in-flight run's controller, null when no run is in flight. */
  let running: AbortController | null = null;
  /** Whether a finished run is still writing its result, which blocks a new start. */
  let finishing = false;
  const progress: SessionProgress = {
    done: 0,
    total: episode.paragraphs.length,
    runFailure: null,
    refusedParagraphIds: [],
    storedTranslationIsStale: false,
  };

  /** Sets the toolbar badge for this tab, once per state. */
  function setBadge(state: BadgeState): void {
    if (lastBadgeState === state) {
      return;
    }
    lastBadgeState = state;
    send({ type: 'setBadge', state }).catch(() => undefined);
  }

  /** Whether a run is in flight. */
  function isRunning(): boolean {
    return running !== null;
  }

  /** Shows the badge of the current state: running wins, then stale, then idle (TR-45). */
  function syncBadge(): void {
    setBadge(isRunning() ? 'running' : progress.storedTranslationIsStale ? 'stale' : 'idle');
  }

  /** Records or clears the context's failure (TR-54). */
  function reportContextFailure(failure: Failure | null): void {
    lastContextFailure = failure;
  }

  /** Records a failure the run reported (TR-54). */
  function reportRunFailure(failure: Failure): void {
    progress.runFailure = failure;
  }

  /** Records the stored-translation decision of the popup record and its badge. */
  function reportStored(hasStored: boolean, stale: boolean): void {
    hasStoredTranslation = hasStored;
    progress.storedTranslationIsStale = stale;
    syncBadge();
  }

  /** Clears the progress and failure of the previous run. */
  function resetRun(): void {
    progress.runFailure = null;
    progress.refusedParagraphIds.length = 0;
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
    showFailure: (failure) => {
      reportRunFailure(failure);
    },
  };

  const context = createSessionContext({
    episode,
    settings: stores.settings,
    catalogs: stores.catalogs,
    episodes: stores.episodes,
    send,
    watch,
    isRunning,
    reportFailure: reportContextFailure,
    reportStored,
  });

  /** Runs the episode when a keyed provider and active model are selected (FR-KEY-04, FR-KEY-11). */
  async function startRun(mode: RunMode): Promise<void> {
    if (running !== null || finishing) {
      return;
    }
    const controller = new AbortController();
    running = controller;
    resetRun();
    /** Whether the pre-run reads are done, so a failure belongs to the run. */
    let inRun = false;
    try {
      await context.refreshContext();
      if (controller.signal.aborted) {
        return;
      }
      const active = (await context.selection()).activeModel;
      if (controller.signal.aborted) {
        return;
      }
      if (active === null || context.keyHints()[keyIdOf(active.provider)]?.present !== true) {
        return;
      }
      const defaultStyle = await context.defaultStyle();
      if (controller.signal.aborted) {
        return;
      }
      syncBadge();
      inRun = true;
      await runEpisode(episode, {
        catalogs: stores.catalogs,
        episodes: stores.episodes,
        send,
        activeModel: active,
        defaultStyle,
        view: runView,
        now,
        signal: controller.signal,
        mode,
      });
    } catch (error) {
      if (error instanceof StorageError) {
        const failure: Failure = { concept: 'episode-record', cause: error.failure };
        if (inRun) {
          reportRunFailure(failure);
        } else {
          reportContextFailure({ concept: 'settings', cause: error.failure });
        }
      } else {
        progress.runFailure = {
          concept: 'translation',
          cause: { source: 'provider', code: 'provider' },
        };
      }
    } finally {
      await finishRun();
    }
  }

  /** Finishes a run: the stored decision, the context, the badge, and the cleared running state. */
  async function finishRun(): Promise<void> {
    finishing = true;
    running = null;
    try {
      await context.refreshContext().catch(() => undefined);
      await context.syncStale().catch(() => undefined);
    } finally {
      finishing = false;
      syncBadge();
    }
  }

  /** Aborts the in-flight run. */
  function stopRun(): void {
    running?.abort();
  }

  /** The state the popup reads, served from the cached records. */
  async function snapshot(): Promise<SessionState> {
    await context.settled();
    // A corrupt settings record falls back to no selection; the context keeps its failure.
    const current: TabSelection = await context.selection().catch(() => ({
      selectedProvider: null,
      activeModel: null,
    }));
    return {
      site: episode.site,
      workId: episode.workId,
      phase: finishing ? 'finishing' : isRunning() ? 'running' : 'idle',
      done: progress.done,
      total: progress.total,
      refusedParagraphIds: [...progress.refusedParagraphIds],
      hasStoredTranslation,
      storedTranslationIsStale: progress.storedTranslationIsStale,
      view,
      selectedProvider: current.selectedProvider,
      activeModel: current.activeModel,
      keyHints: context.keyHints(),
      catalogName: context.catalogName(),
      runFailure: progress.runFailure,
      contextFailure: lastContextFailure,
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
        reportContextFailure({ concept: 'episode-record', cause: error.failure });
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
          void startRun('run');
          return { type: 'ack' };
        case 'stopRun':
          stopRun();
          return { type: 'ack' };
        case 'refreshRun':
          void startRun('refresh');
          return { type: 'ack' };
        case 'setView':
          view = request.view;
          inPage?.setView(view);
          return { type: 'ack' };
        case 'setSelection':
          context.setSelection({
            selectedProvider: request.selectedProvider,
            activeModel: request.activeModel,
          });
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
              return {
                type: 'failure',
                failure: { concept: 'episode-record', cause: error.failure },
              };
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
