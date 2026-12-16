import type { CatalogStore, EpisodeStore, SettingsStore } from '@/domain/ports';
import type { Episode, ModelChoice } from '@/domain/types';
import type { Reply, Request } from '@/messaging/protocol';
import type { Panel, PanelActions, ViewMode } from './panel';
import { type RunView, runEpisode } from './run';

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
  send: (request: Request) => Promise<Reply>;
  /** The view the panel starts in. */
  initialView: ViewMode;
  /** The epoch-millisecond clock. */
  now?: () => number;
}

/** The panel wiring of one episode tab. */
export interface Session {
  readonly actions: PanelActions;
  readonly initialView: ViewMode;
  /** Binds the mounted panel and returns the run's view. */
  attach(panel: Panel): RunView;
}

/**
 * Creates the panel wiring of one episode: start and stop a run, and keep the
 * hint for the session. The view is per tab: it is seeded from the saved
 * default but the panel switch does not write it back. The panel is attached
 * after it is created, so the actions and the view reach it through one
 * binding.
 */
export function createSession({
  episode,
  stores,
  send,
  initialView,
  now = Date.now,
}: SessionOptions): Session {
  let panel: Panel | null = null;
  let kept = false;
  let running: AbortController | null = null;

  const view: RunView = {
    showParagraph: (translation) => panel?.showParagraph(translation),
    showProgress: (done, total) => panel?.showProgress(done, total),
    showRefused: (id) => panel?.showRefused(id),
    showStale: (record) => {
      if (!kept) {
        panel?.showStale(record);
      }
    },
    showError: (code) => panel?.showError(code),
  };

  /** Returns the active model, or asks for a key and returns null (TR-38). */
  async function activeModelOrPrompt(): Promise<ModelChoice | null> {
    const active = (await stores.settings.read())?.activeModel ?? null;
    const hint = active === null ? null : await stores.settings.readKeyHint(active.provider);
    if (hint === null || !hint.present) {
      panel?.showKeyPrompt();
      await send({ type: 'openOptions' });
      return null;
    }
    return active;
  }

  /** Starts a run, or asks for a key first (TR-38). */
  async function start(refresh: boolean): Promise<void> {
    if (running !== null) {
      return;
    }
    const controller = new AbortController();
    running = controller;
    try {
      const active = await activeModelOrPrompt();
      if (active === null || controller.signal.aborted) {
        return;
      }
      await runEpisode(episode, {
        settings: stores.settings,
        catalogs: stores.catalogs,
        episodes: stores.episodes,
        send,
        view,
        catalogEnabled: true,
        now,
        signal: controller.signal,
        refresh,
      });
    } catch {
      panel?.showError('provider');
    } finally {
      running = null;
    }
  }

  const actions: PanelActions = {
    translate() {
      void start(false);
    },
    stop() {
      running?.abort();
    },
    refresh() {
      void start(true);
    },
    keep() {
      kept = true;
    },
    setView(next) {
      panel?.setView(next);
    },
  };

  return {
    actions,
    initialView,
    attach(next) {
      panel = next;
      return view;
    },
  };
}
