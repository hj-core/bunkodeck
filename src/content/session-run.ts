import type { CatalogStore } from '@/domain/catalog';
import type { ModelChoice } from '@/domain/provider';
import { StorageError, type StorageFailure } from '@/domain/storage';
import type { Episode, EpisodeStore, TranslationErrorCode } from '@/domain/translation';
import type { BadgeState, WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { type RunMode, type RunView, runEpisode } from './run';

/** What a run needs from the session. */
export interface RunnerDeps {
  episode: Episode;
  catalogs: CatalogStore;
  episodes: EpisodeStore;
  /** Sends one request to the service worker. */
  send: (request: WorkerRequest) => Promise<WorkerReply>;
  view: RunView;
  /** The tab's model from the cached context. */
  activeModel: () => Promise<ModelChoice | null>;
  /** Whether a key is saved for the active provider. */
  keyPresent: () => boolean;
  /** Re-reads the cached context. */
  refreshContext: () => Promise<void>;
  /** The default style, read at each run. */
  defaultStyle: () => Promise<string | null>;
  /** Re-reads the stored decision. */
  syncStale: () => Promise<void>;
  /** Whether the stored translation is stale. */
  storedIsStale: () => boolean;
  /** Sets the toolbar badge for this tab. */
  setBadge: (state: BadgeState) => void;
  /** Records a storage failure in the session state. */
  reportStorageError: (failure: StorageFailure) => void;
  /** Records a provider error in the session state. */
  reportError: (code: TranslationErrorCode) => void;
  /** Clears the progress and failure of the previous run. */
  resetRun: () => void;
  /** The epoch-millisecond clock. */
  now: () => number;
}

/** The run of one episode tab. */
export interface SessionRunner {
  /** Runs the episode, or asks for a key first (TR-38). */
  startRun(mode: RunMode): Promise<void>;
  /** Aborts the in-flight run. */
  stop(): void;
  /** Whether a run is in flight. */
  isRunning(): boolean;
}

/** Creates the run of one episode tab, which owns its in-flight controller. */
export function createSessionRunner(deps: RunnerDeps): SessionRunner {
  let running: AbortController | null = null;

  async function startRun(mode: RunMode): Promise<void> {
    if (running !== null) {
      return;
    }
    const controller = new AbortController();
    running = controller;
    deps.resetRun();
    try {
      await deps.refreshContext();
      const active = await deps.activeModel();
      if (active === null || !deps.keyPresent()) {
        await deps.send({ type: 'openOptions' });
        return;
      }
      deps.setBadge('running');
      await runEpisode(deps.episode, {
        catalogs: deps.catalogs,
        episodes: deps.episodes,
        send: deps.send,
        activeModel: active,
        defaultStyle: await deps.defaultStyle(),
        view: deps.view,
        now: deps.now,
        signal: controller.signal,
        mode,
      });
    } catch (error) {
      if (error instanceof StorageError) {
        deps.reportStorageError(error.failure);
      } else {
        deps.reportError('provider');
      }
    } finally {
      await finishRun();
    }
  }

  /** Finishes a run: the stored decision, the context, the badge, and the cleared running state. */
  async function finishRun(): Promise<void> {
    try {
      await deps.syncStale().catch((error: unknown) => {
        if (error instanceof StorageError) {
          deps.reportStorageError(error.failure);
        }
      });
      await deps.refreshContext().catch(() => undefined);
      deps.setBadge(deps.storedIsStale() ? 'stale' : 'idle');
    } finally {
      running = null;
    }
  }

  return {
    startRun,
    stop: () => running?.abort(),
    isRunning: () => running !== null,
  };
}
