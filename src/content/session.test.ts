// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import type { Episode, ModelChoice, StoredTranslation } from '@/domain/types';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { memoryArea } from '@/storage/memory-area.fixture';
import { createSettingsStore } from '@/storage/settings';
import type { InPageTranslation } from './in-page';
import { createSession, type SessionStores } from './session';

const model: ModelChoice = { provider: 'opencode-go', model: 'm1' };

const episode: Episode = {
  workId: '101',
  episodeId: '202',
  title: '第一話',
  paragraphs: [{ id: '202:0', parts: [{ kind: 'text', text: '一段落目。' }] }],
};

const stale: StoredTranslation = {
  version: 2,
  workId: '101',
  episodeId: '202',
  sourceFingerprint: 'ffffffffffffffff',
  paragraphs: [{ id: '202:0', text: '旧訳' }],
  translatedBy: model,
  updatedAtMs: 1,
};

/** The stores over one memory area. */
function stores(area = memoryArea()): SessionStores {
  return {
    settings: createSettingsStore(area),
    catalogs: createCatalogStore(area),
    episodes: createEpisodeStore(area),
  };
}

/** An in-page translation that records what it shows. */
function fakeInPage(): InPageTranslation & {
  shown: string[];
  refusedIds: string[];
  views: string[];
} {
  const shown: string[] = [];
  const refusedIds: string[] = [];
  const views: string[] = [];
  return {
    shown,
    refusedIds,
    views,
    element: document.createElement('div'),
    setView(view) {
      views.push(view);
    },
    showParagraph(value) {
      shown.push(value.id);
    },
    showRefused(id) {
      refusedIds.push(id);
    },
  };
}

/** Lets a started run reach its next await. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** What the session sent. */
interface Sent {
  requests: WorkerRequest[];
  replies: Array<WorkerReply | Promise<WorkerReply>>;
  badges: string[];
}

/** One session over a memory area, with a recording in-page translation. */
function harness(initial: Record<string, unknown> = {}) {
  const area = memoryArea(initial);
  const sessionStores = stores(area);
  const sent: Sent = { requests: [], replies: [], badges: [] };
  const session = createSession({
    episode,
    stores: sessionStores,
    initialView: 'bilingual',
    now: () => 1000,
    send(request) {
      sent.requests.push(request);
      if (request.type === 'setBadge') {
        sent.badges.push(request.state);
        return Promise.resolve({ type: 'ack' });
      }
      if (request.type === 'openOptions') {
        return Promise.resolve({ type: 'ack' });
      }
      const reply = sent.replies.shift();
      return reply === undefined ? Promise.reject(new Error('no reply')) : Promise.resolve(reply);
    },
  });
  const inPage = fakeInPage();
  session.attach(inPage);
  return { area, session, sent, inPage, stores: sessionStores };
}

/** Saves a model and a key. */
async function withKey(sessionStores: SessionStores): Promise<void> {
  await sessionStores.settings.write({ version: 1, activeModel: model, view: 'bilingual' });
  await sessionStores.settings.writeKey('opencode-go', 'sk-secret-1234');
}

// TR-38: with no key, Start sends the options open and no batch.
test('TestSessionHandle_StartRunNoKey_Sent_OpenOptions', async () => {
  const h = harness();
  await h.session.handle({ type: 'startRun' });
  await flush();
  const types = h.sent.requests.map((request) => request.type);
  expect(types).toContain('openOptions');
  expect(types).not.toContain('translateBatch');
});

// FR-TRANS-01: with a key, Start runs and injects.
test('TestSessionHandle_StartRunWithKey_Runs_Shows', async () => {
  const h = harness();
  await withKey(h.stores);
  h.sent.replies.push({
    type: 'batch',
    requestId: '202:0',
    translations: [{ id: '202:0', text: '訳' }],
  });
  await h.session.handle({ type: 'startRun' });
  await flush();
  expect(h.inPage.shown).toEqual(['202:0']);
  expect(h.sent.badges).toEqual(['running', 'idle']);
});

// TR-43: a second Start while one runs is ignored.
test('TestSessionHandle_StartRunTwice_Second_Ignored', async () => {
  const h = harness();
  await withKey(h.stores);
  let complete: (reply: WorkerReply) => void = () => {};
  h.sent.replies.push(
    new Promise<WorkerReply>((resolve) => {
      complete = resolve;
    }),
  );
  await h.session.handle({ type: 'startRun' });
  await h.session.handle({ type: 'startRun' });
  await flush();
  expect(h.sent.requests.filter((request) => request.type === 'translateBatch')).toHaveLength(1);
  complete({ type: 'batch', requestId: '202:0', translations: [] });
  await flush();
});

// FR-VIEW-01: a view request is applied to the in-page translation.
test('TestSessionHandle_SetView_Applied_Panel', async () => {
  const h = harness();
  await h.session.handle({ type: 'setView', view: 'original' });
  expect(h.inPage.views).toEqual(['bilingual', 'original']);
});

// FR-KEY-05: a model set for the tab is reported without a settings read.
test('TestSessionHandle_SetModelThenRead_Reports_PerTabModel', async () => {
  const h = harness();
  await h.session.handle({ type: 'setModel', model });
  const reply = await h.session.handle({ type: 'readRunState' });
  expect(reply).toMatchObject({ type: 'runState', state: { model } });
});

// TR-31: the run state reports progress after a run.
test('TestSessionHandle_ReadRunState_Reports_Progress', async () => {
  const h = harness();
  await withKey(h.stores);
  h.sent.replies.push({
    type: 'batch',
    requestId: '202:0',
    translations: [{ id: '202:0', text: '訳' }],
  });
  await h.session.handle({ type: 'startRun' });
  await flush();
  const reply = await h.session.handle({ type: 'readRunState' });
  expect(reply).toMatchObject({ type: 'runState', state: { done: 1, total: 1, running: false } });
});

// TR-28: a stale stored translation is injected on load and badged.
test('TestSessionLoad_StoredStale_Injected_BadgeStale', async () => {
  const h = harness();
  await h.stores.episodes.writeTranslation(stale);
  await h.session.load();
  expect(h.inPage.shown).toEqual(['202:0']);
  expect(h.sent.badges).toEqual(['stale']);
});

// TR-06: a worker request is not a session message.
test('TestSessionHandle_WorkerRequest_Handled_Undefined', async () => {
  const h = harness();
  await expect(h.session.handle({ type: 'readSettings' })).resolves.toBeUndefined();
});

// TR-07: Stop aborts the in-flight request and cancels it in the worker.
test('TestSessionHandle_StopRun_Running_Cancelled', async () => {
  const h = harness();
  await withKey(h.stores);
  let complete: (reply: WorkerReply) => void = () => {};
  h.sent.replies.push(
    new Promise<WorkerReply>((resolve) => {
      complete = resolve;
    }),
  );
  await h.session.handle({ type: 'startRun' });
  await flush();
  await h.session.handle({ type: 'stopRun' });
  expect(h.sent.requests.map((request) => request.type)).toContain('cancel');
  complete({ type: 'batch', requestId: '202:0', translations: [] });
  await flush();
});

// FR-CACHE-04: Refresh re-runs a stored hit.
test('TestSessionHandle_RefreshRun_StoredHit_Sends', async () => {
  const h = harness();
  await withKey(h.stores);
  await h.stores.episodes.writeTranslation(stale);
  h.sent.replies.push({
    type: 'batch',
    requestId: '202:0',
    translations: [{ id: '202:0', text: '新訳' }],
  });
  await h.session.handle({ type: 'refreshRun' });
  await flush();
  expect(h.sent.requests.map((request) => request.type)).toContain('translateBatch');
  expect(h.inPage.shown).toEqual(['202:0']);
});

// TR-45: a refresh of a stale record returns the badge to idle.
test('TestSessionHandle_RefreshAfterStale_BadgeReturned_Idle', async () => {
  const h = harness();
  await withKey(h.stores);
  await h.stores.episodes.writeTranslation(stale);
  await h.session.load();
  h.sent.replies.push({
    type: 'batch',
    requestId: '202:0',
    translations: [{ id: '202:0', text: '新訳' }],
  });
  await h.session.handle({ type: 'refreshRun' });
  await flush();
  expect(h.sent.badges.at(-1)).toBe('idle');
});
