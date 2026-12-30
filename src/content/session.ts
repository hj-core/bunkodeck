import type { CatalogStore } from '@/domain/catalog';
import { type Failure, StorageError } from '@/domain/failure';
import { keyIdOf } from '@/domain/provider';
import type { SettingsReader, ViewMode } from '@/domain/settings';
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
import type { StoredTranslationDecision } from '@/pipeline/lookup';
import { buildFileName } from '@/ui/file-name';
import type { InPageTranslation } from './in-page';
import { injectStored, type RunMode, type RunView, runEpisode } from './run';
import { translationUnitCount } from './run-records';
import { createSessionContext, type TabSelection, type WatchStorage } from './session-context';

/** The storage subscription the session accepts; re-exported for the entrypoint. */
export type { WatchStorage };

/** The stores a session reads and writes. */
export interface SessionStores {
  settings: SettingsReader;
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
  /** Answers one parsed session request. */
  handle(request: SessionRequest): Promise<SessionReply>;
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

/** The download name of an episode export: its site, work and episode IDs, sanitized and capped. */
function episodeFileName(episode: Episode, format: ExportFormat): string {
  const suffix = `.${format === 'html' ? 'html' : 'md'}`;
  return buildFileName(
    `episode-${episode.site}-`,
    `${episode.workId}-${episode.episodeId}`,
    suffix,
  );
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
  /** Whether a stored removal during finishing still needs to clear the display (TR-47, TR-83). */
  let pendingStoredClear = false;
  const progress: SessionProgress = {
    done: 0,
    total: translationUnitCount(episode),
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

  /** Records or clears the context's failure (TR-54); an episode-record failure survives unrelated refreshes. */
  function reportContextFailure(failure: Failure | null): void {
    if (failure === null && lastContextFailure?.concept === 'episode-record') {
      return;
    }
    lastContextFailure = failure;
  }

  /** Clears the episode-record context failure once its record changes or its stored decision is re-evaluated. */
  function clearEpisodeRecordFailure(): void {
    if (lastContextFailure?.concept === 'episode-record') {
      lastContextFailure = null;
    }
  }

  /** Records a failure the run reported (TR-54). */
  function reportRunFailure(failure: Failure): void {
    progress.runFailure = failure;
  }

  /** Records the stored-translation state of the popup record and its badge. */
  function setStoredState(decision: StoredTranslationDecision): void {
    hasStoredTranslation = decision.kind === 'hit';
    progress.storedTranslationIsStale = decision.kind === 'hit' && decision.stale;
    if (decision.kind !== 'corrupt') {
      clearEpisodeRecordFailure();
    }
    syncBadge();
  }

  /** Clears the stored state, badge, in-page translation, progress and refusal state (TR-47, TR-48). */
  function clearStoredDisplay(): void {
    hasStoredTranslation = false;
    progress.storedTranslationIsStale = false;
    syncBadge();
    inPage?.clear();
    progress.done = 0;
    progress.total = translationUnitCount(episode);
    progress.refusedParagraphIds.length = 0;
  }

  /** Applies a stored removal from the watch: idle clears, running ignores, finishing defers. */
  function reportStored(decision: StoredTranslationDecision): void {
    if (isRunning()) {
      return;
    }
    if (finishing) {
      if (decision.kind !== 'hit') {
        pendingStoredClear = true;
      }
      return;
    }
    if (decision.kind === 'hit') {
      setStoredState(decision);
    } else {
      clearStoredDisplay();
      clearEpisodeRecordFailure();
    }
  }

  /** Clears the progress and failure of the previous run. */
  function resetRun(): void {
    progress.runFailure = null;
    progress.refusedParagraphIds.length = 0;
  }

  const runView: RunView = {
    showTranslation: (translation) => inPage?.showTranslation(translation),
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
    hasStoredTranslation: () => hasStoredTranslation,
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
      inPage?.clear();
      progress.done = 0;
      progress.total = translationUnitCount(episode);
      syncBadge();
      inRun = true;
      const stored = await runEpisode(episode, {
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
      if (stored) {
        hasStoredTranslation = true;
        progress.storedTranslationIsStale = false;
        syncBadge();
      }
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
    let decision: StoredTranslationDecision | undefined;
    try {
      await context.refreshContext().catch(() => undefined);
      decision = await context.syncStale().catch(() => undefined);
      if (decision !== undefined) {
        setStoredState(decision);
      }
    } finally {
      finishing = false;
      syncBadge();
    }
    if (pendingStoredClear) {
      pendingStoredClear = false;
      if (decision !== undefined && decision.kind !== 'hit') {
        clearStoredDisplay();
      }
    }
  }

  /** Aborts the in-flight run. */
  function stopRun(): void {
    running?.abort();
  }

  /** Reads the stored translation of the episode and builds its export reply. */
  async function exportEpisodeReply(format: ExportFormat): Promise<SessionReply> {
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
          name: episodeFileName(episode, format),
          text: exportEpisode(episode, record, format, url),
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
      workTitle: episode.workTitle,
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
        setStoredState(decision);
      } catch (error) {
        if (!(error instanceof StorageError)) {
          throw error;
        }
        reportContextFailure({ concept: 'episode-record', cause: error.failure });
      }
      syncBadge();
    },
    async handle(request) {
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
        case 'exportEpisode':
          return exportEpisodeReply(request.format);
        case 'readSessionState':
          return { type: 'sessionState', state: await snapshot() };
      }
    },
  };
}
