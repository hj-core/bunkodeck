import type { CatalogStore } from '@/domain/catalog';
import type { ModelChoice } from '@/domain/provider';
import { StorageError, type StorageFailure } from '@/domain/storage';
import type { Episode, EpisodeStore, TranslationErrorCode } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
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
  /** Shows the toolbar badge of the current run and stored state. */
  syncBadge: () => void;
  /** Records a storage failure in the session state. */
  reportStorageError: (failure: StorageFailure) => void;
  /** Records a pre-run read failure on the context line. */
  reportContextError: (failure: StorageFailure) => void;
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
  /** Whether a finished run is still writing its result, which blocks a new start. */
  let finishing = false;

  async function startRun(mode: RunMode): Promise<void> {
    if (running !== null || finishing) {
      return;
    }
    const controller = new AbortController();
    running = controller;
    deps.resetRun();
    /** Whether the pre-run reads are done, so a failure belongs to the run. */
    let inRun = false;
    try {
      await deps.refreshContext();
      if (controller.signal.aborted) {
        return;
      }
      const active = await deps.activeModel();
      if (controller.signal.aborted) {
        return;
      }
      if (active === null || !deps.keyPresent()) {
        await deps.send({ type: 'openOptions' });
        return;
      }
      const defaultStyle = await deps.defaultStyle();
      if (controller.signal.aborted) {
        return;
      }
      deps.syncBadge();
      inRun = true;
      await runEpisode(deps.episode, {
        catalogs: deps.catalogs,
        episodes: deps.episodes,
        send: deps.send,
        activeModel: active,
        defaultStyle,
        view: deps.view,
        now: deps.now,
        signal: controller.signal,
        mode,
      });
    } catch (error) {
      if (error instanceof StorageError) {
        if (inRun) {
          deps.reportStorageError(error.failure);
        } else {
          deps.reportContextError(error.failure);
        }
      } else {
        deps.reportError('provider');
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
      await deps.syncStale().catch((error: unknown) => {
        if (error instanceof StorageError) {
          deps.reportContextError(error.failure);
        }
      });
      await deps.refreshContext().catch(() => undefined);
    } finally {
      finishing = false;
      deps.syncBadge();
    }
  }

  return {
    startRun,
    stop: () => running?.abort(),
    isRunning: () => running !== null,
  };
}
