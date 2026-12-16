import type { CatalogStore, EpisodeStore, SettingsStore } from '@/domain/ports';
import type { Episode, ModelChoice } from '@/domain/types';
import type {
  BadgeState,
  RunState,
  SessionReply,
  SessionRequest,
  WorkerReply,
  WorkerRequest,
} from '@/messaging/protocol';
import { SessionRequestSchema } from '@/messaging/protocol';
import { episodeRecordKey } from '@/pipeline/episode-record-key';
import { decideStoredTranslation } from '@/pipeline/lookup';
import { sourceFingerprint } from '@/pipeline/source-fingerprint';
import type { InPageTranslation, ViewMode } from './in-page';
import { injectStored, type RunView, runEpisode } from './run';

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

/** The part of the run state the session accumulates. */
interface RunProgress {
  done: number;
  total: number;
  error: RunState['error'];
  stale: boolean;
  refused: string[];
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
  now = Date.now,
}: SessionOptions): Session {
  let inPage: InPageTranslation | null = null;
  let running: AbortController | null = null;
  let view: ViewMode = initialView;
  let model: ModelChoice | null = null;
  let modelSeeded = false;
  let badge: BadgeState | null = null;
  const progress: RunProgress = {
    done: 0,
    total: episode.paragraphs.length,
    error: null,
    stale: false,
    refused: [],
  };

  /** The per-tab model, read once from the settings default. */
  async function activeModel(): Promise<ModelChoice | null> {
    if (!modelSeeded) {
      model = (await stores.settings.read())?.activeModel ?? null;
      modelSeeded = true;
    }
    return model;
  }

  /** Re-reads the stored decision, so the stale state and the badge stay current. */
  async function syncStale(): Promise<void> {
    const key = episodeRecordKey({
      kind: 'translation',
      workId: episode.workId,
      episodeId: episode.episodeId,
    });
    const record = await stores.episodes.readTranslation(key);
    const decision = decideStoredTranslation({
      record,
      sourceFingerprint: sourceFingerprint(episode),
    });
    progress.stale = decision.kind === 'hit' && decision.stale;
  }

  /** Sets the toolbar badge for this tab, once per state. */
  function setBadge(state: BadgeState): void {
    if (badge === state) {
      return;
    }
    badge = state;
    send({ type: 'setBadge', state }).catch(() => undefined);
  }

  const runView: RunView = {
    showParagraph: (translation) => inPage?.showParagraph(translation),
    showRefused: (id) => {
      progress.refused.push(id);
      inPage?.showRefused(id);
    },
    showProgress: (done, total) => {
      progress.done = done;
      progress.total = total;
    },
    showStale: () => {
      progress.stale = true;
      setBadge('stale');
    },
    showError: (code) => {
      progress.error = code;
    },
  };

  /** Runs the episode, or asks for a key first (TR-38). */
  async function startRun(refresh: boolean): Promise<void> {
    if (running !== null) {
      return;
    }
    const controller = new AbortController();
    running = controller;
    progress.error = null;
    progress.refused.length = 0;
    try {
      const active = await activeModel();
      const hint = active === null ? null : await stores.settings.readKeyHint(active.provider);
      if (active === null || hint === null || !hint.present) {
        await send({ type: 'openOptions' });
        return;
      }
      setBadge('running');
      await runEpisode(episode, {
        catalogs: stores.catalogs,
        episodes: stores.episodes,
        send,
        activeModel: active,
        view: runView,
        now,
        signal: controller.signal,
        refresh,
      });
    } catch {
      progress.error = 'provider';
    } finally {
      try {
        await syncStale().catch(() => undefined);
        setBadge(progress.stale ? 'stale' : 'idle');
      } finally {
        running = null;
      }
    }
  }

  /** The state the popup reads. */
  async function snapshot(): Promise<RunState> {
    const active = await activeModel();
    const hint = active === null ? null : await stores.settings.readKeyHint(active.provider);
    const catalog = await stores.catalogs.read(episode.workId);
    return {
      running: running !== null,
      done: progress.done,
      total: progress.total,
      error: progress.error,
      stale: progress.stale,
      view,
      model: active,
      refused: [...progress.refused],
      keyPresent: hint?.present ?? false,
      catalogName: catalog?.name ?? null,
    };
  }

  return {
    initialView,
    attach(next) {
      inPage = next;
      inPage.setView(view);
    },
    async load() {
      const decision = await injectStored(episode, { episodes: stores.episodes, view: runView });
      progress.stale = decision.kind === 'hit' && decision.stale;
      setBadge(progress.stale ? 'stale' : 'idle');
    },
    async handle(message) {
      const parsed = SessionRequestSchema.safeParse(message);
      if (!parsed.success) {
        return undefined;
      }
      const request: SessionRequest = parsed.data;
      switch (request.type) {
        case 'startRun':
          void startRun(false);
          return { type: 'ack' };
        case 'stopRun':
          running?.abort();
          return { type: 'ack' };
        case 'refreshRun':
          void startRun(true);
          return { type: 'ack' };
        case 'setView':
          view = request.view;
          inPage?.setView(view);
          return { type: 'ack' };
        case 'setModel':
          model = request.model;
          modelSeeded = true;
          return { type: 'ack' };
        case 'readRunState':
          return { type: 'runState', state: await snapshot() };
      }
    },
  };
}
