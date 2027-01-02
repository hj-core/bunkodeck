// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import type { Catalog } from '@/domain/catalog';
import { StorageError } from '@/domain/failure';
import type { ModelChoice, TranslatedItem } from '@/domain/provider';
import { DEFAULT_TRANSLATION_STYLE, type SettingsReader, type ViewMode } from '@/domain/settings';
import type { Episode, StoredTranslation } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { KeyHintSchema } from '@/schemas/records';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { memoryArea } from '@/storage/memory-area.fixture';
import { createSettingsStore } from '@/storage/settings';
import type { InPageTranslation } from './in-page';
import { createSession, type SessionStores } from './session';

const model: ModelChoice = { provider: 'opencode-go', model: 'm1' };

const episode: Episode = {
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  workTitle: '作品名',
  episodeTitle: { id: '202:title', section: 'title', text: '第一話' },
  preface: [],
  body: [{ id: '202:body:0', section: 'body', text: '一段落目。' }],
  afterword: [],
  sourceFingerprint: '0123456789abcdef',
};

/** Two paragraphs longer than the batch budget, so each is its own batch. */
const twoBatchEpisode: Episode = {
  ...episode,
  body: [
    { id: '202:body:0', section: 'body', text: 'あ'.repeat(1201) },
    { id: '202:body:1', section: 'body', text: 'あ'.repeat(1201) },
  ],
};

const staleTranslation: StoredTranslation = {
  version: 5,
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  translatedBy: model,
  episodeTitle: '旧題',
  paragraphs: [{ id: '202:body:0', text: '旧訳' }],
  sourceFingerprint: 'ffffffffffffffff',
  updatedAtMs: 1,
};

/** An episode with a preface, a body paragraph and an afterword. */
const sectionEpisode: Episode = {
  ...episode,
  preface: [{ id: '202:preface:0', section: 'preface', text: '前書き。' }],
  body: [{ id: '202:body:0', section: 'body', text: '本文。' }],
  afterword: [{ id: '202:afterword:0', section: 'afterword', text: '後書き。' }],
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
  clears: number;
} {
  const shown: string[] = [];
  const refusedIds: string[] = [];
  const views: string[] = [];
  const state = {
    shown,
    refusedIds,
    views,
    clears: 0,
    element: document.createElement('div'),
    setView(view: ViewMode) {
      views.push(view);
    },
    showTranslation(value: TranslatedItem) {
      shown.push(value.id);
    },
    showRefused(id: string) {
      refusedIds.push(id);
    },
    clear() {
      state.clears += 1;
    },
  };
  return state;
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

/** One storage subscription the session made. */
interface Watch {
  keys: string[];
  fire: (removed: string[]) => void;
  active: boolean;
}

/** One session over a memory area, with a recording in-page translation. */
function createHarness(
  initial: Record<string, unknown> = {},
  watchStorage = true,
  sessionEpisode: Episode = episode,
  wrapSettings: (inner: SettingsReader) => SettingsReader = (inner) => inner,
  wrapSend: (
    send: (request: WorkerRequest) => Promise<WorkerReply>,
  ) => (request: WorkerRequest) => Promise<WorkerReply> = (send) => send,
) {
  const area = memoryArea(initial);
  const sessionStores = stores(area);
  sessionStores.settings = wrapSettings(sessionStores.settings);
  const sent: Sent = { requests: [], replies: [], badges: [] };
  const watches: Watch[] = [];
  const send = wrapSend((request: WorkerRequest): Promise<WorkerReply> => {
    sent.requests.push(request);
    if (request.type === 'setBadge') {
      sent.badges.push(request.state);
      return Promise.resolve({ type: 'ack' });
    }
    if (request.type === 'readKeyHint') {
      const parsed = KeyHintSchema.safeParse(area.values.get(`keyHint:${request.keyId}`));
      return Promise.resolve({
        type: 'keyHint',
        hint: parsed.success ? parsed.data : { version: 1, present: false, last4: '' },
      });
    }
    const reply = sent.replies.shift();
    return reply === undefined ? Promise.reject(new Error('no reply')) : Promise.resolve(reply);
  });
  const session = createSession({
    episode: sessionEpisode,
    stores: sessionStores,
    initialView: 'bilingual',
    url: 'https://kakuyomu.jp/works/101/episodes/202',
    now: () => 1000,
    watch: watchStorage
      ? (keys, listener) => {
          const entry: Watch = { keys, fire: listener, active: true };
          watches.push(entry);
          return () => {
            entry.active = false;
          };
        }
      : undefined,
    send,
  });
  const inPage = fakeInPage();
  session.attach(inPage);
  /** Fires the active subscriptions, as a storage change would. */
  const fireWatch = (removed: string[] = []): void => {
    for (const entry of watches.filter((watch) => watch.active)) {
      entry.fire(removed);
    }
  };
  return { area, session, sent, inPage, stores: sessionStores, watches, fireWatch };
}

/** The stored values of a saved model and key. */
function keyed(): Record<string, unknown> {
  return {
    settings: { version: 2, view: 'bilingual', activeModel: model, defaultStyle: '預設風格' },
    'key:opencode': 'sk-secret-1234',
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
  };
}

/** A settings store whose reads wait for their gate, in call order. */
function gatedSettings(
  inner: SettingsReader,
  gates: Array<Promise<void> | undefined>,
): SettingsReader {
  let call = 0;
  return {
    ...inner,
    async read() {
      const gate = gates[call];
      call += 1;
      if (gate !== undefined) {
        await gate;
      }
      return inner.read();
    },
  };
}

/** The prompt of the first batch request. */
function batchPrompt(requests: WorkerRequest[]): string {
  const batch = requests.find((request) => request.type === 'translateBatch');
  if (batch?.type !== 'translateBatch') {
    throw new Error('expected a batch request');
  }
  return batch.messages[0]?.content ?? '';
}

// FR-KEY-04, FR-KEY-11, TR-38: with no key, Start sends no batch and opens no options page.
test('TestSessionHandle_StartRunNoKey_Starts_NoRun', async () => {
  const harness = createHarness();
  await harness.session.handle({ type: 'startRun' });
  await flush();
  const types = harness.sent.requests.map((request) => request.type);
  expect(types).not.toContain('translateBatch');
});

// FR-KEY-05, FR-KEY-11, TR-21, TR-62: with a key but no default model, Start sends no batch.
test('TestSessionHandle_StartRunNoModel_Starts_NoRun', async () => {
  const harness = createHarness({
    settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: null },
    'key:opencode': 'sk-secret-1234',
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  const types = harness.sent.requests.map((request) => request.type);
  expect(types).not.toContain('translateBatch');
});

// FR-TRANS-01, FR-TRANS-07: with a key, Start runs, shows the in-flight marker and injects.
test('TestSessionHandle_StartRunWithKey_Runs_Shows', async () => {
  const harness = createHarness(keyed());
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  expect(harness.inPage.shown).toEqual(['202:title', '202:body:0']);
  expect(harness.sent.badges).toEqual(['running', 'idle']);
});

// FR-CAT-06, TR-133: an absent settings record resolves the default to the shipped text.
test('TestSessionHandle_AbsentSettingsRecord_DefaultStyle_ShippedText', async () => {
  const harness = createHarness({
    'key:opencode': 'sk-secret-1234',
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
  });
  await harness.session.handle({
    type: 'setSelection',
    selectedProvider: model.provider,
    activeModel: model,
  });
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  expect(batchPrompt(harness.sent.requests)).toContain(DEFAULT_TRANSLATION_STYLE);
});

// FR-CAT-06, TR-133: a changed default reaches the next run of the same tab.
test('TestSessionHandle_DefaultStyleChanged_NextRun_UsesNew', async () => {
  const harness = createHarness(keyed());
  harness.sent.replies.push(
    {
      type: 'batch',
      requestId: '202:body:0',
      translations: [
        { id: '202:title', text: '訳題' },
        { id: '202:body:0', text: '訳' },
      ],
    },
    {
      type: 'batch',
      requestId: '202:body:0',
      translations: [
        { id: '202:title', text: '訳題' },
        { id: '202:body:0', text: '訳' },
      ],
    },
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await createSettingsStore(harness.area).write({
    version: 2,
    view: 'bilingual',
    activeModel: model,
    defaultStyle: '新風格',
  });
  await harness.session.handle({ type: 'refreshRun' });
  await flush();
  const prompts: string[] = [];
  for (const request of harness.sent.requests) {
    if (request.type === 'translateBatch') {
      prompts.push(request.messages[0]?.content ?? '');
    }
  }
  expect(prompts.at(-1)).toContain('新風格');
});

// FR-STOR-01, TR-44, TR-135: a corrupt settings record is reported on the context line only.
test('TestSessionHandle_CorruptSettings_Reported_StorageError', async () => {
  const harness = createHarness({
    settings: { version: 1 },
    'key:opencode': 'sk-secret-1234',
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: {
      phase: 'idle',
      runFailure: null,
      contextFailure: {
        concept: 'settings',
        cause: { source: 'storage', code: 'corrupt', recordKey: 'settings' },
      },
    },
  });
});

// FR-STOR-02, TR-44, TR-54: a batch failure reaches the session state as a translation concept failure.
test('TestSessionHandle_BatchStorageError_Reported_TranslationFailure', async () => {
  const harness = createHarness(keyed());
  harness.sent.replies.push({
    type: 'failure',
    failure: {
      concept: 'translation',
      cause: {
        source: 'storage',
        code: 'quota',
        recordKey: 'checkpoint:kakuyomu:101:202',
        detail: null,
      },
    },
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: {
      phase: 'idle',
      runFailure: {
        concept: 'translation',
        cause: {
          source: 'storage',
          code: 'quota',
          recordKey: 'checkpoint:kakuyomu:101:202',
        },
      },
    },
  });
});

// TR-43, NFR-ETH-01: a second Start while one runs is ignored.
test('TestSessionHandle_StartRunTwice_Second_Ignored', async () => {
  const harness = createHarness(keyed());
  let complete: (reply: WorkerReply) => void = () => {};
  harness.sent.replies.push(
    new Promise<WorkerReply>((resolve) => {
      complete = resolve;
    }),
  );
  await harness.session.handle({ type: 'startRun' });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  expect(harness.sent.requests.filter((request) => request.type === 'translateBatch')).toHaveLength(
    1,
  );
  complete({ type: 'batch', requestId: '202:body:0', translations: [] });
  await flush();
});

// FR-VIEW-01, FR-VIEW-04: a view request is applied to the in-page translation.
test('TestSessionHandle_SetView_Applied_Panel', async () => {
  const harness = createHarness();
  await harness.session.handle({ type: 'setView', view: 'original' });
  expect(harness.inPage.views.at(-1)).toBe('original');
});

// FR-KEY-05, TR-21: a selection set for the tab is reported without a settings read.
test('TestSessionHandle_SetSelectionThenRead_Reports_PerTabModel', async () => {
  const harness = createHarness({
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
  });
  await harness.session.handle({
    type: 'setSelection',
    selectedProvider: model.provider,
    activeModel: model,
  });
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { selectedProvider: model.provider, activeModel: model },
  });
});

// FR-TRANS-04, TR-31: the session state reports progress after a run.
test('TestSessionHandle_ReadSessionState_Reports_Progress', async () => {
  const harness = createHarness(keyed());
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { done: 2, total: 2, phase: 'idle', workId: '101' },
  });
});

// TR-129: the session state carries the site of the open episode, not a constant.
test('TestSessionHandle_NarouEpisode_ReadSessionState_ReportsSite', async () => {
  const narou: Episode = {
    site: 'narou',
    workId: 'n1234ab',
    episodeId: '1',
    workTitle: '作品名',
    episodeTitle: { id: '1:title', section: 'title', text: '第一話' },
    preface: [],
    body: [{ id: '1:body:0', section: 'body', text: '一段落目。' }],
    afterword: [],
    sourceFingerprint: '0123456789abcdef',
  };
  const harness = createHarness({}, true, narou);
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { site: 'narou', workId: 'n1234ab' },
  });
});

// TR-129: the session state carries the work title from the open page.
test('TestSessionHandle_WorkTitle_ReadSessionState_ReportsWorkTitle', async () => {
  const harness = createHarness();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { workTitle: '作品名' },
  });
});

// FR-CACHE-08, TR-28, TR-45, TR-74: a stale stored translation is injected on load and badged.
test('TestSessionLoad_StoredStale_Injected_BadgeStale', async () => {
  const harness = createHarness();
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  expect(harness.inPage.shown).toEqual(['202:title', '202:body:0']);
  expect(harness.sent.badges).toEqual(['stale']);
});

// TR-96: an old stored translation is shown without added indentation and kept unchanged.
test('TestSessionLoad_OldStoredTranslation_Shown_KeptUnchanged', async () => {
  const translationKey = 'translation:kakuyomu:101:202';
  const indentedEpisode: Episode = {
    ...episode,
    body: [{ id: '202:body:0', section: 'body', text: '　一段落目。' }],
  };
  const stored: StoredTranslation = {
    version: 5,
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
    translatedBy: model,
    episodeTitle: '旧題',
    paragraphs: [{ id: '202:body:0', text: '旧訳' }],
    sourceFingerprint: episode.sourceFingerprint,
    updatedAtMs: 1,
  };
  const harness = createHarness({ [translationKey]: stored }, true, indentedEpisode);
  await harness.session.load();
  expect(harness.inPage.shown).toEqual(['202:title', '202:body:0']);
  expect(harness.area.values.get(translationKey)).toEqual(stored);
});

// FR-TRANS-08, TR-07, TR-83: Stop aborts the in-flight request and cancels it in the worker.
test('TestSessionHandle_StopRun_Running_Cancelled', async () => {
  const harness = createHarness(keyed());
  let complete: (reply: WorkerReply) => void = () => {};
  harness.sent.replies.push(
    new Promise<WorkerReply>((resolve) => {
      complete = resolve;
    }),
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await harness.session.handle({ type: 'stopRun' });
  expect(harness.sent.requests.map((request) => request.type)).toContain('cancel');
  complete({ type: 'batch', requestId: '202:body:0', translations: [] });
  await flush();
});

// FR-CACHE-04: Refresh re-runs a stored hit.
test('TestSessionHandle_RefreshRun_StoredHit_Sends', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '新題' },
      { id: '202:body:0', text: '新訳' },
    ],
  });
  await harness.session.handle({ type: 'refreshRun' });
  await flush();
  expect(harness.sent.requests.map((request) => request.type)).toContain('translateBatch');
  expect(harness.inPage.shown).toEqual(['202:title', '202:body:0']);
});

// TR-45: a refresh of a stale record returns the badge to idle.
test('TestSessionHandle_RefreshAfterStale_BadgeReturned_Idle', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '新題' },
      { id: '202:body:0', text: '新訳' },
    ],
  });
  await harness.session.handle({ type: 'refreshRun' });
  await flush();
  expect(harness.sent.badges.at(-1)).toBe('idle');
});

// TR-24, TR-66: the hint comes through the worker, never from the key record.
test('TestSessionAttach_KeySaved_HintSent_NoDirectRead', async () => {
  const harness = createHarness(keyed());
  await flush();
  expect(harness.sent.requests.map((request) => request.type)).toContain('readKeyHint');
  expect(harness.area.reads).not.toContainEqual(['keyHint:opencode']);
  expect(harness.area.reads).not.toContainEqual(['key:opencode']);
});

// FR-STOR-01, TR-44, TR-54, TR-136: a corrupt stored translation is recorded as an episode-record failure, not a startup failure.
test('TestSessionLoad_CorruptStored_Reported_ContextFailure', async () => {
  const harness = createHarness({ 'translation:kakuyomu:101:202': { version: 2 } });
  await flush();
  await expect(harness.session.load()).resolves.toBeUndefined();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: {
      contextFailure: {
        concept: 'episode-record',
        cause: {
          source: 'storage',
          code: 'corrupt',
          recordKey: 'translation:kakuyomu:101:202',
        },
      },
    },
  });
  expect(harness.area.values.get('translation:kakuyomu:101:202')).toEqual({ version: 2 });
});

// FR-STOR-01, TR-44, TR-54, TR-136: an unrelated watched change while idle keeps a corrupt stored translation's alert.
test('TestSessionHandle_CorruptStoredUnrelatedWatch_Changed_KeepsContextFailure', async () => {
  const translationKey = 'translation:kakuyomu:101:202';
  const harness = createHarness({ [translationKey]: { version: 2 } });
  await flush();
  await harness.session.load();
  const before = await harness.session.handle({ type: 'readSessionState' });
  expect(before).toMatchObject({
    type: 'sessionState',
    state: {
      contextFailure: {
        concept: 'episode-record',
        cause: { source: 'storage', code: 'corrupt', recordKey: translationKey },
      },
    },
  });
  harness.fireWatch();
  await flush();
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: {
      contextFailure: {
        concept: 'episode-record',
        cause: { source: 'storage', code: 'corrupt', recordKey: translationKey },
      },
    },
  });
  expect(harness.area.values.get(translationKey)).toEqual({ version: 2 });
});

// FR-STOR-01, FR-STOR-07, FR-CACHE-06, TR-44, TR-47, TR-54, TR-136: clearing a corrupt stored translation clears its alert.
test('TestSessionHandle_CorruptStoredCleared_Watch_ClearsContextFailure', async () => {
  const translationKey = 'translation:kakuyomu:101:202';
  const harness = createHarness({ [translationKey]: { version: 2 } });
  await flush();
  await harness.session.load();
  harness.area.values.delete(translationKey);
  harness.fireWatch([translationKey]);
  await flush();
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: { contextFailure: null, hasStoredTranslation: false },
  });
});

// FR-STOR-01, FR-CACHE-01, TR-44, TR-54, TR-136: replacing a corrupt stored translation with a completed run clears its alert.
test('TestSessionHandle_CorruptStoredRepaired_Finished_ClearsContextFailure', async () => {
  const translationKey = 'translation:kakuyomu:101:202';
  const harness = createHarness({ ...keyed(), [translationKey]: { version: 2 } });
  await flush();
  await harness.session.load();
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: { contextFailure: null, hasStoredTranslation: true },
  });
  const stored = harness.area.values.get(translationKey) as StoredTranslation;
  expect(stored.version).toBe(5);
  expect(stored.episodeTitle).toBe('訳題');
  expect(stored.paragraphs).toEqual([{ id: '202:body:0', text: '訳' }]);
});

// FR-STOR-01, FR-CACHE-01, TR-44, TR-136: a corrupt stored translation does not abort a started run and is replaced on completion.
test('TestSessionHandle_CorruptTranslation_Started_Replaced', async () => {
  const translationKey = 'translation:kakuyomu:101:202';
  const harness = createHarness({ ...keyed(), [translationKey]: { version: 2 } });
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  expect(harness.inPage.shown).toEqual(['202:title', '202:body:0']);
  const stored = harness.area.values.get(translationKey) as StoredTranslation;
  expect(stored.version).toBe(5);
  expect(stored.episodeTitle).toBe('訳題');
  expect(stored.paragraphs).toEqual([{ id: '202:body:0', text: '訳' }]);
});

// FR-STOR-01, FR-CAT-01, TR-44, TR-54, TR-88: a corrupt catalog during a run is reported as a catalog failure with its subject.
test('TestSessionHandle_CorruptCatalog_Started_ReportedCatalogFailure', async () => {
  const harness = createHarness({ ...keyed(), 'catalog:kakuyomu:101': { version: 99 } });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  const catalogFailure = {
    concept: 'catalog',
    subject: { site: 'kakuyomu', workId: '101' },
    cause: {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'catalog:kakuyomu:101',
    },
  };
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { runFailure: catalogFailure, contextFailure: catalogFailure },
  });
  expect(harness.sent.requests.map((request) => request.type)).not.toContain('translateBatch');
});

// FR-STOR-01, TR-44, TR-54, TR-88: an episode-record write failure during a run stays an episode-record failure.
test('TestSessionHandle_TranslationWriteFailed_Reported_EpisodeRecord', async () => {
  const harness = createHarness(keyed());
  harness.stores.episodes = {
    ...harness.stores.episodes,
    writeTranslation: () =>
      Promise.reject(new StorageError('quota', 'translation:kakuyomu:101:202', 'full')),
  };
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: {
      runFailure: {
        concept: 'episode-record',
        cause: {
          source: 'storage',
          code: 'quota',
          recordKey: 'translation:kakuyomu:101:202',
        },
      },
    },
  });
});

// TR-31, TR-67: every key hint record is watched and stays bound across selections.
test('TestSyncWatch_SetSelection_Subscribed_HintKeys', async () => {
  const harness = createHarness();
  await flush();
  await harness.session.handle({
    type: 'setSelection',
    selectedProvider: model.provider,
    activeModel: model,
  });
  await flush();
  expect(harness.watches.at(-1)?.keys).toContain('keyHint:opencode');
  expect(harness.watches.at(-1)?.keys).toContain('keyHint:gemini');
  expect(harness.watches.at(-1)?.keys).toContain('keyHint:vercel');
  expect(harness.watches.at(-1)?.active).toBe(true);
});

// FR-KEY-01, FR-KEY-05, TR-21, TR-24, TR-67: a Vercel key and selection start a run on the Vercel provider.
test('TestSessionHandle_VercelKeyAndSelection_StartRun_SendsBatch', async () => {
  const vercelModel: ModelChoice = { provider: 'vercel', model: 'openai/gpt-test' };
  const harness = createHarness({
    settings: { version: 2, view: 'bilingual', activeModel: vercelModel, defaultStyle: null },
    'key:vercel': 'sk-vercel-1234',
    'keyHint:vercel': { version: 1, present: true, last4: '1234' },
  });
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  const batch = harness.sent.requests.find((request) => request.type === 'translateBatch');
  expect(batch?.type === 'translateBatch' ? batch.model : null).toEqual(vercelModel);
  expect(harness.inPage.shown).toEqual(['202:title', '202:body:0']);
});

// TR-67: a key saved while the tab is open is reported by the next read.
test('TestSyncWatch_KeySaved_Fired_ReportsKeyHints', async () => {
  const harness = createHarness();
  await harness.session.handle({
    type: 'setSelection',
    selectedProvider: model.provider,
    activeModel: model,
  });
  await flush();
  await createSettingsStore(harness.area).writeKey('opencode', 'sk-secret-1234');
  harness.fireWatch();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { keyHints: { opencode: { present: true } } },
  });
});

// TR-31: a catalog saved while the tab is open is reported by the next read.
test('TestSyncWatch_CatalogSaved_Fired_ReportsName', async () => {
  const catalog: Catalog = {
    version: 3,
    site: 'kakuyomu',
    workId: '101',
    name: '作品名',
    style: null,
    terms: [],
    notes: null,
    updatedAtMs: 1,
  };
  const harness = createHarness();
  await harness.session.handle({
    type: 'setSelection',
    selectedProvider: model.provider,
    activeModel: model,
  });
  await flush();
  await harness.stores.catalogs.write(catalog);
  harness.fireWatch();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({ type: 'sessionState', state: { catalogName: '作品名' } });
});

// TR-31, TR-67: a read right after setSelection waits for the queued refresh.
test('TestSessionHandle_SetSelectionThenRead_Reports_NewKeyHints', async () => {
  const harness = createHarness();
  await flush();
  await createSettingsStore(harness.area).writeKey('opencode', 'sk-secret-1234');
  await harness.session.handle({
    type: 'setSelection',
    selectedProvider: model.provider,
    activeModel: model,
  });
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { keyHints: { opencode: { present: true } } },
  });
});

// TR-31, TR-67: the session works without an injected subscription.
test('TestSessionAttach_NoWatch_ReadState_ReportsContext', async () => {
  const harness = createHarness({}, false);
  await flush();
  expect(harness.watches).toEqual([]);
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: {
      keyHints: {
        opencode: { present: false },
        gemini: { present: false },
        vercel: { present: false },
      },
      catalogName: null,
    },
  });
});

// FR-EXPORT-01, FR-EXPORT-05, FR-EXPORT-06, TR-29: the stored translation exports with the page URL in both formats.
test.each([
  ['HTML', 'html'],
  ['Markdown', 'markdown'],
] as const)('TestSessionHandle_%sExport_Stored_ServedWithURL', async (_case, format) => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  const reply = await harness.session.handle({ type: 'exportEpisode', format });
  expect(reply).toMatchObject({
    type: 'export',
    file: { name: `episode-kakuyomu-101-202.${format === 'html' ? 'html' : 'md'}` },
  });
  const file = reply?.type === 'export' ? reply.file : null;
  expect(file?.text).toContain('https://kakuyomu.jp/works/101/episodes/202');
  expect(file?.text).toContain('旧訳');
});

// FR-EXPORT-05, TR-06: no stored translation exports nothing.
test('TestSessionHandle_Export_NoRecord_ServedNull', async () => {
  const harness = createHarness();
  await expect(harness.session.handle({ type: 'exportEpisode', format: 'html' })).resolves.toEqual({
    type: 'export',
    file: null,
  });
});

// FR-EXPORT-01: a long episode export name is still a valid HTML filename.
test('TestSessionHandle_ExportLongEpisodeIDs_Served_SanitizedName', async () => {
  const longEpisode: Episode = {
    site: 'kakuyomu',
    workId: '1'.repeat(80),
    episodeId: '2'.repeat(80),
    workTitle: '作品名',
    episodeTitle: { id: `${'2'.repeat(80)}:title`, section: 'title', text: '第一話' },
    preface: [],
    body: [
      {
        id: `${'2'.repeat(80)}:body:0`,
        section: 'body',
        text: '一段落目。',
      },
    ],
    afterword: [],
    sourceFingerprint: '0123456789abcdef',
  };
  const harness = createHarness({}, true, longEpisode);
  await harness.stores.episodes.writeTranslation({
    version: 5,
    site: longEpisode.site,
    workId: longEpisode.workId,
    episodeId: longEpisode.episodeId,
    translatedBy: model,
    episodeTitle: '旧題',
    paragraphs: [{ id: longEpisode.body[0]?.id ?? '', text: '訳' }],
    sourceFingerprint: null,
    updatedAtMs: 1,
  });
  const reply = await harness.session.handle({ type: 'exportEpisode', format: 'html' });
  const file = reply?.type === 'export' ? reply.file : null;
  expect(file?.name.startsWith('episode-kakuyomu-')).toBe(true);
  expect(file?.name.endsWith('.html')).toBe(true);
});

// FR-STOR-01, TR-44, TR-54, TR-136: a corrupt stored translation rejects the export with an episode-record failure.
test('TestSessionHandle_Export_CorruptRecord_ServedFailure', async () => {
  const harness = createHarness({ 'translation:kakuyomu:101:202': { version: 2 } });
  const reply = await harness.session.handle({ type: 'exportEpisode', format: 'html' });
  expect(reply).toMatchObject({
    type: 'failure',
    failure: {
      concept: 'episode-record',
      cause: {
        source: 'storage',
        code: 'corrupt',
        recordKey: 'translation:kakuyomu:101:202',
      },
    },
  });
});

// FR-EXPORT-05, TR-31: a completed run stores the translation and the state reports it.
test('TestReadSessionState_RunStored_Reported_StoredTrue', async () => {
  const harness = createHarness(keyed());
  harness.sent.replies.push({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({ type: 'sessionState', state: { hasStoredTranslation: true } });
});

// FR-EXPORT-05, TR-31: the session state reports a stored translation, and a clear updates it.
test('TestReadSessionState_StoredThenCleared_Reported_UpdatesStored', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  await flush();
  const before = await harness.session.handle({ type: 'readSessionState' });
  expect(before).toMatchObject({ type: 'sessionState', state: { hasStoredTranslation: true } });
  expect(harness.watches.at(-1)?.keys).toContain('translation:kakuyomu:101:202');
  harness.area.values.delete('translation:kakuyomu:101:202');
  harness.fireWatch(['translation:kakuyomu:101:202']);
  await flush();
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({ type: 'sessionState', state: { hasStoredTranslation: false } });
});

// FR-EXPORT-05, TR-31: a read after a watched storage change waits for its stored decision.
test('TestReadSessionState_WatchedClearThenRead_Reports_ClearedStored', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  await flush();
  harness.area.values.delete('translation:kakuyomu:101:202');
  harness.fireWatch(['translation:kakuyomu:101:202']);
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({ type: 'sessionState', state: { hasStoredTranslation: false } });
});

// TR-45: clearing the stored translation clears the stale badge.
test('TestSyncWatch_StoredTranslationCleared_Badge_ReturnedIdle', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  expect(harness.sent.badges).toEqual(['stale']);
  harness.area.values.delete('translation:kakuyomu:101:202');
  await flush();
  harness.fireWatch(['translation:kakuyomu:101:202']);
  await flush();
  expect(harness.sent.badges.at(-1)).toBe('idle');
});

// TR-44, TR-54: a storage refresh after a run keeps the failure the run reported.
test('TestSessionHandle_StorageErrorThenRefresh_Reported_Kept', async () => {
  const harness = createHarness(keyed());
  const failure = {
    concept: 'translation',
    cause: {
      source: 'storage',
      code: 'quota',
      recordKey: 'checkpoint:kakuyomu:101:202',
      detail: null,
    },
  } as const;
  harness.sent.replies.push({ type: 'failure', failure });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  harness.fireWatch();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { runFailure: failure },
  });
});

// TR-44, TR-54: a context failure and its repair leave the run's failure shown.
test('TestSessionHandle_RunErrorThenContextError_Reported_RunKept', async () => {
  const harness = createHarness(keyed());
  const runFailure = {
    concept: 'translation',
    cause: {
      source: 'storage',
      code: 'quota',
      recordKey: 'checkpoint:kakuyomu:101:202',
      detail: null,
    },
  } as const;
  harness.sent.replies.push({ type: 'failure', failure: runFailure });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  harness.area.values.set('catalog:kakuyomu:101', { version: 99 });
  harness.fireWatch();
  await flush();
  const during = await harness.session.handle({ type: 'readSessionState' });
  expect(during).toMatchObject({
    type: 'sessionState',
    state: {
      runFailure,
      contextFailure: {
        concept: 'catalog',
        subject: { site: 'kakuyomu', workId: '101' },
        cause: {
          source: 'storage',
          code: 'corrupt',
          recordKey: 'catalog:kakuyomu:101',
        },
      },
    },
  });
  harness.area.values.delete('catalog:kakuyomu:101');
  harness.fireWatch();
  await flush();
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: { runFailure, contextFailure: null },
  });
});

// FR-TRANS-08, TR-83: a stop during the pre-run refresh starts no run.
test('TestSessionHandle_StopDuringRefresh_Handled_NoRunStarted', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const harness = createHarness(keyed(), true, episode, (inner) => gatedSettings(inner, [gate]));
  await harness.session.handle({ type: 'startRun' });
  await harness.session.handle({ type: 'stopRun' });
  release();
  await flush();
  expect(harness.sent.badges).not.toContain('running');
  expect(harness.sent.requests.map((request) => request.type)).not.toContain('translateBatch');
  expect(harness.inPage.shown).toEqual([]);
});

// FR-TRANS-08, TR-83: a stop during the default-style read starts no run.
test('TestSessionHandle_StopDuringDefaultStyle_Handled_NoRunStarted', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const harness = createHarness(keyed(), true, episode, (inner) =>
    gatedSettings(inner, [undefined, gate]),
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await harness.session.handle({ type: 'stopRun' });
  release();
  await flush();
  expect(harness.sent.badges).not.toContain('running');
  expect(harness.sent.requests.map((request) => request.type)).not.toContain('translateBatch');
});

// FR-TRANS-08, TR-83: a stop during the model read starts no run.
test('TestSessionHandle_StopDuringActiveModel_Handled_NoRunStarted', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const harness = createHarness(
    {
      ...keyed(),
      settings: { version: 2, view: 'bilingual', activeModel: null, defaultStyle: '預設風格' },
    },
    true,
    episode,
    (inner) => gatedSettings(inner, [undefined, undefined, gate]),
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await harness.session.handle({ type: 'stopRun' });
  release();
  await flush();
  expect(harness.sent.badges).not.toContain('running');
  expect(harness.sent.requests.map((request) => request.type)).not.toContain('translateBatch');
});

// TR-44, TR-54: a new run clears the retained failure, so a later context error can clear again.
test('TestSessionHandle_RunErrorThenNewRun_Reported_Resets', async () => {
  const harness = createHarness(keyed());
  harness.sent.replies.push(
    {
      type: 'failure',
      failure: {
        concept: 'translation',
        cause: {
          source: 'storage',
          code: 'quota',
          recordKey: 'checkpoint:kakuyomu:101:202',
          detail: null,
        },
      },
    },
    {
      type: 'batch',
      requestId: '202:body:0',
      translations: [
        { id: '202:title', text: '訳題' },
        { id: '202:body:0', text: '訳' },
      ],
    },
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  harness.area.values.set('catalog:kakuyomu:101', { version: 99 });
  harness.fireWatch();
  await flush();
  harness.area.values.delete('catalog:kakuyomu:101');
  harness.fireWatch();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({ type: 'sessionState', state: { runFailure: null } });
});

// TR-31: a start while the finished run is still writing is ignored.
test('TestSessionHandle_StartRunWhileFinishing_Second_Ignored', async () => {
  const area = memoryArea();
  const baseStores = stores(area);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let gated = false;
  const episodes = {
    ...baseStores.episodes,
    async readTranslation(key: string): Promise<StoredTranslation | null> {
      if (!gated) {
        gated = true;
        await gate;
      }
      return baseStores.episodes.readTranslation(key);
    },
  };
  const sent: WorkerRequest[] = [];
  const session = createSession({
    episode,
    stores: { ...baseStores, episodes },
    initialView: 'bilingual',
    url: 'https://kakuyomu.jp/works/101/episodes/202',
    send(request) {
      sent.push(request);
      return Promise.resolve({ type: 'ack' });
    },
  });
  await session.handle({ type: 'startRun' });
  await flush();
  await session.handle({ type: 'startRun' });
  release();
  await flush();
  await flush();
  expect(sent.filter((request) => request.type === 'translateBatch')).toHaveLength(0);
});

// TR-31: the session state reports the finishing phase while a finished run writes.
test('TestSessionHandle_ReadSessionStateDuringFinish_Read_ReportsFinishing', async () => {
  const area = memoryArea();
  const baseStores = stores(area);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let gated = false;
  const episodes = {
    ...baseStores.episodes,
    async readTranslation(key: string): Promise<StoredTranslation | null> {
      if (!gated) {
        gated = true;
        await gate;
      }
      return baseStores.episodes.readTranslation(key);
    },
  };
  const session = createSession({
    episode,
    stores: { ...baseStores, episodes },
    initialView: 'bilingual',
    url: 'https://kakuyomu.jp/works/101/episodes/202',
    send: () => Promise.resolve({ type: 'ack' }),
  });
  await session.handle({ type: 'startRun' });
  await flush();
  const during = await session.handle({ type: 'readSessionState' });
  expect(during).toMatchObject({
    type: 'sessionState',
    state: { phase: 'finishing' },
  });
  release();
  await flush();
  await flush();
  const after = await session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: { phase: 'idle' },
  });
});

// FR-STOR-01, TR-44, TR-54, TR-136: a stored-translation read failure at finish is reported on the context line and kept.
test('TestSessionHandle_StoredReadFailsAtFinish_Finished_ContextErrorKept', async () => {
  const area = memoryArea();
  const baseStores = stores(area);
  const episodes = {
    ...baseStores.episodes,
    readTranslation: () =>
      Promise.reject(new StorageError('corrupt', 'translation:kakuyomu:101:202', 'bad')),
  };
  const session = createSession({
    episode,
    stores: { ...baseStores, episodes },
    initialView: 'bilingual',
    url: 'https://kakuyomu.jp/works/101/episodes/202',
    send: () => Promise.resolve({ type: 'ack' }),
  });
  await session.handle({ type: 'startRun' });
  await flush();
  const reply = await session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: {
      phase: 'idle',
      runFailure: null,
      contextFailure: {
        concept: 'episode-record',
        cause: {
          source: 'storage',
          code: 'corrupt',
          recordKey: 'translation:kakuyomu:101:202',
        },
      },
    },
  });
});

// FR-KEY-01, FR-KEY-05, FR-KEY-10, TR-21, TR-24, TR-61, TR-67: settings saved in Options reach an open tab without reload.
test('TestSessionHandle_SettingsSavedOnOpenTab_Read_ReportsSelectionAndHintsWithoutReload', async () => {
  const harness = createHarness();
  await flush();
  const before = await harness.session.handle({ type: 'readSessionState' });
  expect(before).toMatchObject({
    type: 'sessionState',
    state: {
      selectedProvider: null,
      activeModel: null,
      keyHints: { opencode: { present: false } },
    },
  });
  expect(harness.watches.at(-1)?.keys).toContain('settings');
  harness.area.values.set('settings', {
    version: 2,
    view: 'bilingual',
    activeModel: model,
    defaultStyle: '預設風格',
  });
  harness.area.values.set('keyHint:opencode', { version: 1, present: true, last4: '1234' });
  harness.fireWatch();
  await flush();
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: {
      selectedProvider: model.provider,
      activeModel: model,
      keyHints: { opencode: { present: true } },
    },
  });
  expect(harness.watches.at(-1)?.keys).toContain('keyHint:opencode');
  expect(harness.watches.at(-1)?.keys).toContain('keyHint:gemini');
});

// FR-STOR-01, FR-KEY-01, TR-24, TR-44, TR-135: repairing a corrupt settings record reaches the popup state.
test('TestSessionHandle_CorruptSettingsRepaired_Read_ReportsContextRecovered', async () => {
  const harness = createHarness({ settings: { version: 99 } });
  await flush();
  const before = await harness.session.handle({ type: 'readSessionState' });
  expect(before).toMatchObject({
    type: 'sessionState',
    state: {
      contextFailure: {
        concept: 'settings',
        cause: { source: 'storage', code: 'corrupt', recordKey: 'settings' },
      },
    },
  });
  expect(harness.watches.at(-1)?.keys).toContain('settings');
  harness.area.values.set('settings', {
    version: 2,
    view: 'bilingual',
    activeModel: model,
    defaultStyle: '預設風格',
  });
  harness.area.values.set('keyHint:opencode', { version: 1, present: true, last4: '1234' });
  harness.fireWatch();
  await flush();
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: {
      selectedProvider: model.provider,
      activeModel: model,
      keyHints: { opencode: { present: true } },
      contextFailure: null,
    },
  });
});

// FR-TRANS-04, TR-28, TR-127, TR-139: starting a run clears old in-page blocks and resets progress to 0.
test.each(['startRun', 'refreshRun'] as const)(
  'TestSessionHandle_%s_Started_ClearsInPageAndResetsProgress',
  async (type) => {
    const harness = createHarness(keyed());
    let complete: (reply: WorkerReply) => void = () => {};
    harness.sent.replies.push(
      new Promise<WorkerReply>((resolve) => {
        complete = resolve;
      }),
    );
    const clears = harness.inPage.clears;
    await harness.session.handle({ type });
    await flush();
    expect(harness.inPage.clears).toBe(clears + 1);
    const during = await harness.session.handle({ type: 'readSessionState' });
    expect(during).toMatchObject({
      type: 'sessionState',
      state: { phase: 'running', done: 0, total: 2 },
    });
    complete({
      type: 'batch',
      requestId: '202:body:0',
      translations: [
        { id: '202:title', text: '訳題' },
        { id: '202:body:0', text: '訳' },
      ],
    });
    await flush();
    await flush();
  },
);

// FR-CACHE-07, TR-28, TR-127: a run start clears old blocks before injecting a stored hit.
test('TestSessionHandle_StartRunWithStoredHit_Started_ClearsBeforeInjecting', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  const clears = harness.inPage.clears;
  await harness.session.handle({ type: 'startRun' });
  await flush();
  expect(harness.inPage.clears).toBe(clears + 1);
  expect(harness.inPage.shown.at(-1)).toBe('202:body:0');
});

// FR-CACHE-06, TR-47, TR-123, TR-127, UI-08: an idle clear removes in-page blocks and resets progress.
test('TestSessionHandle_IdleClear_WithStoredTranslation_ClearsInPageAndProgress', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  await flush();
  const clears = harness.inPage.clears;
  harness.area.values.delete('translation:kakuyomu:101:202');
  harness.fireWatch(['translation:kakuyomu:101:202']);
  await flush();
  expect(harness.inPage.clears).toBe(clears + 1);
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: {
      done: 0,
      total: 2,
      hasStoredTranslation: false,
      refusedItemIds: [],
    },
  });
});

// FR-CACHE-06, FR-TRANS-04, TR-47, TR-123, TR-139: a sectioned stored translation counts N = title plus all paragraphs, and clear resets to 0/N.
test('TestSessionHandle_SectionStored_Cleared_ResetsProgressToZeroOfN', async () => {
  const harness = createHarness(keyed(), true, sectionEpisode);
  await harness.stores.episodes.writeTranslation({
    version: 5,
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
    translatedBy: model,
    episodeTitle: '訳題',
    paragraphs: [
      { id: '202:preface:0', text: '前訳' },
      { id: '202:body:0', text: '本訳' },
      { id: '202:afterword:0', text: '後訳' },
    ],
    sourceFingerprint: sectionEpisode.sourceFingerprint,
    updatedAtMs: 1,
  });
  await harness.session.load();
  await flush();
  const loaded = await harness.session.handle({ type: 'readSessionState' });
  expect(loaded).toMatchObject({
    type: 'sessionState',
    state: { done: 4, total: 4, hasStoredTranslation: true },
  });

  harness.area.values.delete('translation:kakuyomu:101:202');
  harness.fireWatch(['translation:kakuyomu:101:202']);
  await flush();
  const cleared = await harness.session.handle({ type: 'readSessionState' });
  expect(cleared).toMatchObject({
    type: 'sessionState',
    state: { done: 0, total: 4, hasStoredTranslation: false },
  });
});

// FR-CACHE-06, TR-47, TR-123: removing the checkpoint key while a stored translation remains keeps the page.
test('TestSessionHandle_CheckpointRemovedWithStoredTranslation_Kept_DoesNotClear', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  await flush();
  const clears = harness.inPage.clears;
  const shown = harness.inPage.shown.length;
  harness.fireWatch(['checkpoint:kakuyomu:101:202']);
  await flush();
  expect(harness.inPage.clears).toBe(clears);
  expect(harness.inPage.shown).toHaveLength(shown);
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { done: 2, total: 2, hasStoredTranslation: true },
  });
});

// FR-CACHE-06, TR-123: removing the checkpoint of a stopped run clears its shown state.
test('TestSessionHandle_StoppedRunCheckpointRemoved_Cleared_ClearsInPageAndProgress', async () => {
  const harness = createHarness(keyed(), true, twoBatchEpisode);
  let completeSecond: (reply: WorkerReply) => void = () => {};
  harness.sent.replies.push(
    Promise.resolve({
      type: 'batch',
      requestId: '202:body:0',
      translations: [
        { id: '202:title', text: '訳題' },
        { id: '202:body:0', text: '訳0' },
      ],
    }),
    new Promise<WorkerReply>((resolve) => {
      completeSecond = resolve;
    }),
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  await harness.session.handle({ type: 'stopRun' });
  completeSecond({
    type: 'failure',
    requestId: '202:body:1',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'provider' } },
  });
  await flush();
  await flush();
  harness.area.values.delete('checkpoint:kakuyomu:101:202');
  const clears = harness.inPage.clears;
  harness.fireWatch(['checkpoint:kakuyomu:101:202']);
  await flush();
  expect(harness.inPage.clears).toBe(clears + 1);
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { done: 0, total: 3, hasStoredTranslation: false, refusedItemIds: [] },
  });
});

// FR-CACHE-06, TR-47, TR-123, TR-127: an idle clear also clears refusal state.
test('TestSessionHandle_IdleClear_AfterRefusal_ClearsRefusalState', async () => {
  const harness = createHarness(keyed());
  harness.sent.replies.push({
    type: 'failure',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'refused' } },
  });
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  const before = await harness.session.handle({ type: 'readSessionState' });
  expect(before).toMatchObject({
    type: 'sessionState',
    state: { refusedItemIds: ['202:title', '202:body:0'] },
  });
  const clears = harness.inPage.clears;
  harness.fireWatch(['translation:kakuyomu:101:202']);
  await flush();
  expect(harness.inPage.clears).toBe(clears + 1);
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: { done: 0, refusedItemIds: [] },
  });
});

// FR-CACHE-06, TR-47, TR-123: a stored write does not rebuild the open page.
test('TestSessionHandle_IdleStoredWrite_Ignored_KeepsInPage', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  await flush();
  await harness.stores.episodes.writeTranslation({
    ...staleTranslation,
    paragraphs: [{ id: '202:body:0', text: '新訳' }],
  });
  const clears = harness.inPage.clears;
  const shown = harness.inPage.shown.length;
  harness.fireWatch([]);
  await flush();
  expect(harness.inPage.clears).toBe(clears);
  expect(harness.inPage.shown).toHaveLength(shown);
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { done: 2, total: 2, hasStoredTranslation: true },
  });
});

// FR-CACHE-09, TR-47, TR-123: a clear during a run is ignored and the run stores its result.
test('TestSessionHandle_ClearDuringRun_Ignored_RunContinuesAndStores', async () => {
  const harness = createHarness(keyed());
  let complete: (reply: WorkerReply) => void = () => {};
  harness.sent.replies.push(
    new Promise<WorkerReply>((resolve) => {
      complete = resolve;
    }),
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  const clears = harness.inPage.clears;
  harness.area.values.delete('translation:kakuyomu:101:202');
  harness.fireWatch(['translation:kakuyomu:101:202']);
  await flush();
  expect(harness.inPage.clears).toBe(clears);
  const during = await harness.session.handle({ type: 'readSessionState' });
  expect(during).toMatchObject({ type: 'sessionState', state: { phase: 'running' } });
  complete({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await flush();
  await flush();
  const after = await harness.session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: { phase: 'idle', done: 2, total: 2, hasStoredTranslation: true },
  });
});

// FR-TRANS-08, TR-83, TR-123: a stopped run keeps its shown blocks and progress.
test('TestSessionHandle_StoppedRun_NoStoredTranslation_KeepsShownProgress', async () => {
  const harness = createHarness(keyed(), true, twoBatchEpisode);
  let completeSecond: (reply: WorkerReply) => void = () => {};
  harness.sent.replies.push(
    Promise.resolve({
      type: 'batch',
      requestId: '202:body:0',
      translations: [
        { id: '202:title', text: '訳題' },
        { id: '202:body:0', text: '訳0' },
      ],
    }),
    new Promise<WorkerReply>((resolve) => {
      completeSecond = resolve;
    }),
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  await harness.session.handle({ type: 'stopRun' });
  completeSecond({
    type: 'failure',
    requestId: '202:body:1',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'provider' } },
  });
  await flush();
  await flush();
  const clears = harness.inPage.clears;
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { phase: 'idle', done: 2, total: 3, hasStoredTranslation: false },
  });
  expect(harness.inPage.clears).toBe(clears);
});

// FR-CACHE-09, TR-123: a clear during finishing clears in-page and progress after finishing.
test('TestSessionHandle_ClearDuringFinishing_Finished_ClearsInPageAndProgress', async () => {
  const area = memoryArea(keyed());
  const baseStores = stores(area);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let gated = false;
  const episodes = {
    ...baseStores.episodes,
    async readTranslation(key: string): Promise<StoredTranslation | null> {
      if (!gated) {
        gated = true;
        await gate;
      }
      return baseStores.episodes.readTranslation(key);
    },
  };
  const watches: Array<{ fire: (removed: string[]) => void; active: boolean }> = [];
  const session = createSession({
    episode,
    stores: { ...baseStores, episodes },
    initialView: 'bilingual',
    url: 'https://kakuyomu.jp/works/101/episodes/202',
    now: () => 1000,
    watch: (_keys, listener) => {
      const entry = { fire: listener, active: true };
      watches.push(entry);
      return () => {
        entry.active = false;
      };
    },
    send(request) {
      if (request.type === 'setBadge') {
        return Promise.resolve({ type: 'ack' });
      }
      if (request.type === 'readKeyHint') {
        const parsed = KeyHintSchema.safeParse(area.values.get(`keyHint:${request.keyId}`));
        return Promise.resolve({
          type: 'keyHint',
          hint: parsed.success ? parsed.data : { version: 1, present: false, last4: '' },
        });
      }
      if (request.type === 'translateBatch') {
        return Promise.resolve({
          type: 'batch',
          requestId: request.requestId,
          translations: [
            { id: '202:title', text: '訳題' },
            { id: '202:body:0', text: '訳' },
          ],
        });
      }
      return Promise.resolve({ type: 'ack' });
    },
  });
  const inPage = fakeInPage();
  session.attach(inPage);
  await session.handle({ type: 'refreshRun' });
  let during: unknown = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    during = await session.handle({ type: 'readSessionState' });
    if (
      typeof during === 'object' &&
      during !== null &&
      'state' in during &&
      (during as { state: { phase: string } }).state.phase === 'finishing'
    ) {
      break;
    }
    await flush();
  }
  expect(during).toMatchObject({ type: 'sessionState', state: { phase: 'finishing' } });
  const clears = inPage.clears;
  area.values.delete('translation:kakuyomu:101:202');
  for (const watch of watches.filter((entry) => entry.active)) {
    watch.fire(['translation:kakuyomu:101:202']);
  }
  await flush();
  release();
  await flush();
  await flush();
  expect(inPage.clears).toBeGreaterThan(clears);
  const after = await session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: { phase: 'idle', done: 0, total: 2, hasStoredTranslation: false },
  });
});

// FR-CACHE-09, TR-123: a clear queued during a run does not clear the completed translation after finishing.
test('TestSessionHandle_ClearQueuedDuringRunThenCompleted_Finished_KeepsNewTranslation', async () => {
  let holdKeyHint = false;
  let releaseKeyHint: () => void = () => {};
  const keyHintGate = new Promise<void>((resolve) => {
    releaseKeyHint = resolve;
  });
  const harness = createHarness(
    keyed(),
    true,
    episode,
    (inner) => inner,
    (send) => (request) => {
      if (holdKeyHint && request.type === 'readKeyHint') {
        holdKeyHint = false;
        return keyHintGate.then(() => send(request));
      }
      return send(request);
    },
  );
  let complete: (reply: WorkerReply) => void = () => {};
  harness.sent.replies.push(
    new Promise<WorkerReply>((resolve) => {
      complete = resolve;
    }),
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  const clears = harness.inPage.clears;
  holdKeyHint = true;
  harness.area.values.delete('translation:kakuyomu:101:202');
  harness.fireWatch(['translation:kakuyomu:101:202']);
  complete({
    type: 'batch',
    requestId: '202:body:0',
    translations: [
      { id: '202:title', text: '訳題' },
      { id: '202:body:0', text: '訳' },
    ],
  });
  await flush();
  releaseKeyHint();
  await flush();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { phase: 'idle', done: 2, total: 2, hasStoredTranslation: true },
  });
  expect(harness.inPage.clears).toBe(clears);
  expect(harness.inPage.shown).toEqual(['202:title', '202:body:0']);
});

// FR-CACHE-09, TR-123: a clear queued during a stopped or failed run does not clear its shown progress.
test('TestSessionHandle_ClearQueuedDuringRunThenStopped_Finished_KeepsShownProgress', async () => {
  let holdKeyHint = false;
  let releaseKeyHint: () => void = () => {};
  const keyHintGate = new Promise<void>((resolve) => {
    releaseKeyHint = resolve;
  });
  const harness = createHarness(
    keyed(),
    true,
    twoBatchEpisode,
    (inner) => inner,
    (send) => (request) => {
      if (holdKeyHint && request.type === 'readKeyHint') {
        holdKeyHint = false;
        return keyHintGate.then(() => send(request));
      }
      return send(request);
    },
  );
  let completeSecond: (reply: WorkerReply) => void = () => {};
  harness.sent.replies.push(
    Promise.resolve({
      type: 'batch',
      requestId: '202:body:0',
      translations: [
        { id: '202:title', text: '訳題' },
        { id: '202:body:0', text: '訳0' },
      ],
    }),
    new Promise<WorkerReply>((resolve) => {
      completeSecond = resolve;
    }),
  );
  await harness.session.handle({ type: 'startRun' });
  await flush();
  await flush();
  const clears = harness.inPage.clears;
  holdKeyHint = true;
  harness.area.values.delete('translation:kakuyomu:101:202');
  harness.fireWatch(['translation:kakuyomu:101:202']);
  await harness.session.handle({ type: 'stopRun' });
  completeSecond({
    type: 'failure',
    requestId: '202:body:1',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'provider' } },
  });
  await flush();
  releaseKeyHint();
  await flush();
  await flush();
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { phase: 'idle', done: 2, total: 3, hasStoredTranslation: false },
  });
  expect(harness.inPage.clears).toBe(clears);
  expect(harness.inPage.shown).toEqual(['202:title', '202:body:0']);
});

// FR-CACHE-09, TR-123: a deferred clear during finishing does not clear when the post-finishing check finds a stored translation.
test('TestSessionHandle_ClearDuringFinishingWithStoredTranslation_Finished_KeepsStoredDisplay', async () => {
  const area = memoryArea(keyed());
  const baseStores = stores(area);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let gated = false;
  const episodes = {
    ...baseStores.episodes,
    async readTranslation(key: string): Promise<StoredTranslation | null> {
      if (!gated) {
        gated = true;
        await gate;
      }
      return baseStores.episodes.readTranslation(key);
    },
  };
  const watches: Array<{ fire: (removed: string[]) => void; active: boolean }> = [];
  const session = createSession({
    episode,
    stores: { ...baseStores, episodes },
    initialView: 'bilingual',
    url: 'https://kakuyomu.jp/works/101/episodes/202',
    now: () => 1000,
    watch: (_keys, listener) => {
      const entry = { fire: listener, active: true };
      watches.push(entry);
      return () => {
        entry.active = false;
      };
    },
    send(request) {
      if (request.type === 'setBadge') {
        return Promise.resolve({ type: 'ack' });
      }
      if (request.type === 'readKeyHint') {
        const parsed = KeyHintSchema.safeParse(area.values.get(`keyHint:${request.keyId}`));
        return Promise.resolve({
          type: 'keyHint',
          hint: parsed.success ? parsed.data : { version: 1, present: false, last4: '' },
        });
      }
      if (request.type === 'translateBatch') {
        return Promise.resolve({
          type: 'batch',
          requestId: request.requestId,
          translations: [
            { id: '202:title', text: '訳題' },
            { id: '202:body:0', text: '訳' },
          ],
        });
      }
      return Promise.resolve({ type: 'ack' });
    },
  });
  const inPage = fakeInPage();
  session.attach(inPage);
  await session.handle({ type: 'refreshRun' });
  let during: unknown = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    during = await session.handle({ type: 'readSessionState' });
    if (
      typeof during === 'object' &&
      during !== null &&
      'state' in during &&
      (during as { state: { phase: string } }).state.phase === 'finishing'
    ) {
      break;
    }
    await flush();
  }
  expect(during).toMatchObject({ type: 'sessionState', state: { phase: 'finishing' } });
  const clears = inPage.clears;
  for (const watch of watches.filter((entry) => entry.active)) {
    watch.fire(['translation:kakuyomu:101:202']);
  }
  await flush();
  release();
  await flush();
  await flush();
  expect(inPage.clears).toBe(clears);
  const after = await session.handle({ type: 'readSessionState' });
  expect(after).toMatchObject({
    type: 'sessionState',
    state: { phase: 'idle', done: 2, total: 2, hasStoredTranslation: true },
  });
});

// TR-24, TR-31, TR-123: a watched non-record key change leaves the in-page state unchanged.
test('TestSessionHandle_WatchOtherKeyChanged_NoClear_KeepsStoredState', async () => {
  const harness = createHarness(keyed());
  await harness.stores.episodes.writeTranslation(staleTranslation);
  await harness.session.load();
  await flush();
  const clears = harness.inPage.clears;
  harness.fireWatch(['settings']);
  await flush();
  expect(harness.inPage.clears).toBe(clears);
  const reply = await harness.session.handle({ type: 'readSessionState' });
  expect(reply).toMatchObject({
    type: 'sessionState',
    state: { done: 2, total: 2, hasStoredTranslation: true },
  });
});
