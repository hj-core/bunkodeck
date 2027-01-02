import { expect, test } from 'vitest';
import { type Failure, StorageError } from '@/domain/failure';
import type { ModelChoice } from '@/domain/provider';
import { DEFAULT_SETTINGS, type Settings, type SettingsReader } from '@/domain/settings';
import type { Episode, StoredTranslation } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import type { StoredTranslationDecision } from '@/pipeline/lookup';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { type MemoryArea, memoryArea } from '@/storage/memory-area.fixture';
import { createSettingsStore } from '@/storage/settings';
import { createSessionContext, touchesWatchedKey } from './session-context';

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

const settings: Settings = {
  version: 2,
  view: 'bilingual',
  activeModel: model,
  defaultStyle: '自訂風格',
};

/** One stored translation record of the episode with the given source fingerprint. */
function storedTranslation(sourceFingerprint: string): StoredTranslation {
  return {
    version: 5,
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
    translatedBy: model,
    episodeTitle: '訳題',
    paragraphs: [{ id: '202:body:0', text: '訳' }],
    sourceFingerprint,
    updatedAtMs: 1,
  };
}

/** One context over an area, with the watch keys and failures it reported. */
function createContext(
  area: MemoryArea,
  options: {
    send?: (request: WorkerRequest) => Promise<WorkerReply>;
    wrapSettings?: (store: SettingsReader) => SettingsReader;
    isRunning?: () => boolean;
    hasStoredTranslation?: () => boolean;
  } = {},
) {
  const watched: string[][] = [];
  const watches: Array<{ keys: string[]; fire: (removed: string[]) => void; active: boolean }> = [];
  const failures: string[] = [];
  const storedReports: StoredTranslationDecision[] = [];
  let lastFailure: Failure | null = null;
  const rawSettings = createSettingsStore(area);
  const context = createSessionContext({
    episode,
    settings: options.wrapSettings?.(rawSettings) ?? rawSettings,
    catalogs: createCatalogStore(area),
    episodes: createEpisodeStore(area),
    send: options.send ?? (() => Promise.resolve({ type: 'ack' })),
    watch: (keys, listener) => {
      watched.push(keys);
      const entry = { keys, fire: listener, active: true };
      watches.push(entry);
      return () => {
        entry.active = false;
      };
    },
    isRunning: options.isRunning ?? (() => false),
    hasStoredTranslation: options.hasStoredTranslation ?? (() => false),
    reportFailure: (failure) => {
      lastFailure = failure;
      if (failure !== null) {
        failures.push(failure.cause.code);
      }
    },
    reportStored: (decision) => {
      storedReports.push(decision);
    },
  });
  const fireWatch = (removed: string[] = []): void => {
    for (const watch of watches.filter((entry) => entry.active)) {
      watch.fire(removed);
    }
  };
  return {
    context,
    failures,
    storedReports,
    watched,
    watches,
    fireWatch,
    lastFailure: () => lastFailure,
  };
}

// TR-24: the session watches the catalog, the key hint and the episode record, never the full key.
test('TestTouchesWatchedKey_ChangedKeys_Checked_MatchesWatchedKey', () => {
  const keys = [
    'settings',
    'catalog:kakuyomu:101',
    'keyHint:opencode',
    'translation:kakuyomu:101:202',
  ];
  const cases: Array<[string, boolean]> = [
    ['keyHint:opencode', true],
    ['settings', true],
    ['catalog:kakuyomu:101', true],
    ['translation:kakuyomu:101:202', true],
    ['key:opencode', false],
  ];
  for (const [changed, expected] of cases) {
    expect(touchesWatchedKey(keys, [changed]), changed).toBe(expected);
  }
});

// FR-STOR-01, TR-44, TR-54, TR-84: a corrupt settings record is reported with its concept, and the catalog watch still binds.
test('TestSessionContextRefresh_CorruptSettings_ReportsFailure_SyncsWatch', async () => {
  const area = memoryArea({ settings: { version: 99 } });
  const { context, failures, watched, lastFailure } = createContext(area);
  await expect(context.refreshContext()).resolves.toBeUndefined();
  expect(failures).toEqual(['corrupt']);
  expect(lastFailure()).toMatchObject({
    concept: 'settings',
    cause: { source: 'storage', code: 'corrupt', recordKey: 'settings' },
  });
  expect(watched.at(-1)).toContain('catalog:kakuyomu:101');
});

// FR-KEY-10, TR-21, TR-44, TR-61: a failed settings read is not cached; a saved model is read on the next call.
test('TestSessionContextActiveModel_FailedThenSaved_Read_Retries', async () => {
  const area = memoryArea({ settings: { version: 99 } });
  const { context } = createContext(area);
  await expect(context.activeModel()).rejects.toBeInstanceOf(StorageError);
  await area.set({ settings });
  await expect(context.activeModel()).resolves.toEqual(model);
});

// FR-KEY-10, TR-21, TR-61: an unconfigured model is not cached; a later saved model reaches the tab.
test('TestSessionContextActiveModel_NullThenSaved_Read_ReReads', async () => {
  const area = memoryArea();
  const { context } = createContext(area);
  await expect(context.activeModel()).resolves.toBeNull();
  await area.set({ settings });
  await expect(context.activeModel()).resolves.toEqual(model);
});

// FR-CAT-06, TR-50: a failed settings read falls back to the shipped default style.
test('TestSessionContextDefaultStyle_CorruptSettings_Read_ShippedStyle', async () => {
  const area = memoryArea({ settings: { version: 99 } });
  const { context } = createContext(area);
  await expect(context.defaultStyle()).resolves.toBe(DEFAULT_SETTINGS.defaultStyle);
});

// FR-STOR-01, TR-24, TR-44, TR-54, TR-84: a corrupt catalog is reported with its subject, and the watch still binds.
test('TestSessionContextRefresh_CorruptCatalog_ReportsFailure_SyncsWatch', async () => {
  const area = memoryArea({ settings, 'catalog:kakuyomu:101': { version: 99 } });
  const { context, failures, watched, lastFailure } = createContext(area);
  await expect(context.refreshContext()).resolves.toBeUndefined();
  expect(failures).toEqual(['corrupt']);
  expect(lastFailure()).toMatchObject({
    concept: 'catalog',
    subject: { site: 'kakuyomu', workId: '101' },
    cause: { source: 'storage', code: 'corrupt', recordKey: 'catalog:kakuyomu:101' },
  });
  expect(watched.at(-1)).toContain('catalog:kakuyomu:101');
});

// TR-21: a selection set while a settings read is pending is kept when it settles null.
test('TestSessionContextSelection_SelectionSetDuringPendingNull_Read_KeepsSelection', async () => {
  const area = memoryArea();
  const { context } = createContext(area);
  const pending = context.activeModel();
  context.setSelection({ selectedProvider: 'opencode-go', activeModel: model });
  await pending;
  await expect(context.activeModel()).resolves.toEqual(model);
  await expect(context.selection()).resolves.toEqual({
    selectedProvider: 'opencode-go',
    activeModel: model,
  });
});

// TR-21: a selection set while a settings read is pending is kept when it fails.
test('TestSessionContextSelection_SelectionSetDuringPendingFailure_Read_KeepsSelection', async () => {
  const area = memoryArea({ settings: { version: 99 } });
  const { context } = createContext(area);
  const pending = context.activeModel();
  context.setSelection({ selectedProvider: 'opencode-go', activeModel: model });
  await expect(pending).rejects.toBeInstanceOf(StorageError);
  await expect(context.activeModel()).resolves.toEqual(model);
});

// FR-KEY-01, TR-24, TR-67: every key hint is watched and updated live.
test('TestSessionContextRefresh_KeySaved_Fired_ReportsAllKeyHints', async () => {
  const area = memoryArea();
  const { context, watched, fireWatch } = createContext(area, {
    send: (request) =>
      request.type === 'readKeyHint'
        ? Promise.resolve({
            type: 'keyHint',
            hint:
              area.values.get(`keyHint:${request.keyId}`) !== undefined
                ? { version: 1, present: true, last4: '1234' }
                : { version: 1, present: false, last4: '' },
          })
        : Promise.resolve({ type: 'ack' }),
  });
  await context.refreshContext();
  expect(context.keyHints().opencode.present).toBe(false);
  expect(context.keyHints().gemini.present).toBe(false);
  expect(context.keyHints().vercel.present).toBe(false);
  expect(watched.at(-1)).toContain('keyHint:opencode');
  expect(watched.at(-1)).toContain('keyHint:gemini');
  expect(watched.at(-1)).toContain('keyHint:vercel');
  await area.set({
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
    'keyHint:gemini': { version: 1, present: true, last4: '5678' },
    'keyHint:vercel': { version: 1, present: true, last4: '9012' },
  });
  fireWatch();
  await context.settled();
  expect(context.keyHints().opencode.present).toBe(true);
  expect(context.keyHints().gemini.present).toBe(true);
  expect(context.keyHints().vercel.present).toBe(true);
});

// TR-21, TR-61: a chosen tab selection is kept when the saved default model changes.
test('TestSessionContextSelection_SettingsSavedWithNewDefault_Fired_KeepsChosenSelection', async () => {
  const area = memoryArea({ settings });
  const { context, fireWatch } = createContext(area);
  await context.refreshContext();
  const chosen: ModelChoice = { provider: 'opencode-zen', model: 'z1' };
  context.setSelection({ selectedProvider: chosen.provider, activeModel: chosen });
  await context.settled();
  await area.set({ settings: { ...settings, activeModel: { provider: 'gemini', model: 'g1' } } });
  fireWatch();
  await context.settled();
  await expect(context.activeModel()).resolves.toEqual(chosen);
});

// TR-21: an explicit clear persists across settings refreshes and does not re-seed.
test('TestSessionContextSelection_Cleared_Refresh_StaysCleared', async () => {
  const area = memoryArea({
    settings,
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
  });
  const { context, fireWatch } = createContext(area, {
    send: (request) =>
      request.type === 'readKeyHint'
        ? Promise.resolve({
            type: 'keyHint',
            hint:
              area.values.get(`keyHint:${request.keyId}`) !== undefined
                ? { version: 1, present: true, last4: '1234' }
                : { version: 1, present: false, last4: '' },
          })
        : Promise.resolve({ type: 'ack' }),
  });
  await context.refreshContext();
  await expect(context.selection()).resolves.toEqual({
    selectedProvider: 'opencode-go',
    activeModel: model,
  });
  context.setSelection({ selectedProvider: null, activeModel: null });
  await context.settled();
  fireWatch();
  await context.settled();
  await expect(context.selection()).resolves.toEqual({
    selectedProvider: null,
    activeModel: null,
  });
});

// FR-KEY-17, TR-37, TR-62: deleting the selected provider's key clears the tab selection; another key is unaffected.
test('TestSessionContextRefresh_KeyDeleted_Refreshed_ClearsAffectedSelectionOnly', async () => {
  const area = memoryArea({
    settings,
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
    'keyHint:gemini': { version: 1, present: true, last4: '5678' },
  });
  const { context, fireWatch } = createContext(area, {
    send: (request) =>
      request.type === 'readKeyHint'
        ? Promise.resolve({
            type: 'keyHint',
            hint:
              area.values.get(`keyHint:${request.keyId}`) !== undefined
                ? { version: 1, present: true, last4: '1234' }
                : { version: 1, present: false, last4: '' },
          })
        : Promise.resolve({ type: 'ack' }),
  });
  await context.refreshContext();
  area.values.delete('keyHint:opencode');
  fireWatch();
  await context.settled();
  await expect(context.selection()).resolves.toEqual({
    selectedProvider: null,
    activeModel: null,
  });

  const gemini: ModelChoice = { provider: 'gemini', model: 'g1' };
  context.setSelection({ selectedProvider: 'gemini', activeModel: gemini });
  await context.settled();
  area.values.delete('keyHint:opencode');
  fireWatch();
  await context.settled();
  await expect(context.selection()).resolves.toEqual({
    selectedProvider: 'gemini',
    activeModel: gemini,
  });
  area.values.delete('keyHint:gemini');
  fireWatch();
  await context.settled();
  await expect(context.selection()).resolves.toEqual({
    selectedProvider: null,
    activeModel: null,
  });

  const vercel: ModelChoice = { provider: 'vercel', model: 'openai/gpt-test' };
  area.values.set('keyHint:vercel', { version: 1, present: true, last4: '9012' });
  context.setSelection({ selectedProvider: 'vercel', activeModel: vercel });
  await context.settled();
  area.values.delete('keyHint:vercel');
  fireWatch();
  await context.settled();
  await expect(context.selection()).resolves.toEqual({
    selectedProvider: null,
    activeModel: null,
  });
});

// FR-STOR-01, TR-44, TR-54, TR-84: a corrupt stored translation read by syncStale is reported as an episode record failure and corrupt.
test('TestSessionContextSyncStale_CorruptTranslation_Read_ReportsFailure', async () => {
  const area = memoryArea({ settings, 'translation:kakuyomu:101:202': { version: 2 } });
  const { context, storedReports, lastFailure } = createContext(area);
  await expect(context.syncStale()).resolves.toEqual({ kind: 'corrupt' });
  expect(lastFailure()).toMatchObject({
    concept: 'episode-record',
    cause: {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'translation:kakuyomu:101:202',
    },
  });
  expect(storedReports).toEqual([]);
});

// FR-CACHE-06, TR-47: a translation removal during a queued refresh reports miss without reading the translation.
test('TestSessionContextWatch_TranslationRemovedDuringQueuedRefresh_Fired_ReportsMissWithoutRead', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let settingsReads = 0;
  const area = memoryArea({
    settings: { ...settings, activeModel: null },
    'translation:kakuyomu:101:202': { version: 2 },
  });
  const { context, fireWatch, storedReports, lastFailure } = createContext(area, {
    wrapSettings: (inner) => ({
      ...inner,
      async read() {
        settingsReads += 1;
        if (settingsReads === 2) {
          await gate;
        }
        return inner.read();
      },
    }),
  });
  await context.refreshContext();
  const pending = context.refreshContext();
  area.reads.length = 0;
  fireWatch(['translation:kakuyomu:101:202']);
  release();
  await pending;
  await context.settled();
  expect(storedReports.at(-1)).toEqual({ kind: 'miss' });
  expect(area.reads).not.toContainEqual(['translation:kakuyomu:101:202']);
  expect(lastFailure()).toBeNull();
});

// FR-CACHE-09, TR-47, TR-83: whether a run is in flight is captured when the watch event fires.
test('TestSessionContextWatch_RemovalObservedWhileRunning_Fired_DoesNotReportStored', async () => {
  let running = true;
  let started: () => void = () => {};
  const startedPromise = new Promise<void>((resolve) => {
    started = resolve;
  });
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let settingsReads = 0;
  const area = memoryArea({
    settings: { ...settings, activeModel: null },
  });
  const { context, fireWatch, storedReports } = createContext(area, {
    isRunning: () => running,
    wrapSettings: (inner) => ({
      ...inner,
      async read() {
        settingsReads += 1;
        if (settingsReads === 2) {
          started();
          await gate;
        }
        return inner.read();
      },
    }),
  });
  await context.refreshContext();
  const pending = context.refreshContext();
  await startedPromise;
  fireWatch(['translation:kakuyomu:101:202']);
  running = false;
  release();
  await pending;
  await context.settled();
  expect(storedReports).toEqual([]);
});

// FR-KEY-05, FR-KEY-17, TR-21, TR-37: a concurrent selection change survives a stale absent-hint snapshot.
test('TestSessionContextRefresh_SetSelectionDuringHintRead_Fired_KeepsLiveSelection', async () => {
  const geminiModel: ModelChoice = { provider: 'gemini', model: 'g1' };
  const area = memoryArea({
    settings: { ...settings, activeModel: geminiModel },
    'keyHint:opencode': { version: 1, present: true, last4: '1234' },
  });
  let geminiStarted: () => void = () => {};
  const geminiStartedPromise = new Promise<void>((resolve) => {
    geminiStarted = resolve;
  });
  let releaseGemini: () => void = () => {};
  const geminiGate = new Promise<void>((resolve) => {
    releaseGemini = resolve;
  });
  let started = false;
  const { context } = createContext(area, {
    send: (request): Promise<WorkerReply> => {
      if (request.type !== 'readKeyHint') {
        return Promise.resolve({ type: 'ack' });
      }
      if (request.keyId === 'opencode') {
        return Promise.resolve({
          type: 'keyHint',
          hint:
            area.values.get('keyHint:opencode') !== undefined
              ? { version: 1, present: true, last4: '1234' }
              : { version: 1, present: false, last4: '' },
        });
      }
      if (!started) {
        started = true;
        geminiStarted();
      }
      return geminiGate.then(() => ({
        type: 'keyHint',
        hint: { version: 1, present: false, last4: '' },
      }));
    },
  });
  const refreshing = context.refreshContext();
  await geminiStartedPromise;
  context.setSelection({ selectedProvider: 'opencode-go', activeModel: model });
  releaseGemini();
  await refreshing;
  await context.settled();
  await expect(context.selection()).resolves.toEqual({
    selectedProvider: 'opencode-go',
    activeModel: model,
  });
});

// TR-31, TR-54: work queued while settled awaits a pending watch refresh is still awaited.
test('TestSessionContextSettled_WatchFiresWhileRefreshPending_Fired_AwaitsNewWork', async () => {
  const area = memoryArea({ settings });
  const originalGet = area.get.bind(area);
  let startedFirst: () => void = () => {};
  const startedFirstPromise = new Promise<void>((resolve) => {
    startedFirst = resolve;
  });
  let releaseFirst: () => void = () => {};
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let startedSecond: () => void = () => {};
  const startedSecondPromise = new Promise<void>((resolve) => {
    startedSecond = resolve;
  });
  let releaseSecond: () => void = () => {};
  const secondGate = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  let catalogReads = 0;
  const { context, fireWatch } = createContext(area);
  await context.refreshContext();
  area.get = async (keys) => {
    const names = keys === null ? [] : Array.isArray(keys) ? keys : [keys];
    if (names.some((name) => name.startsWith('catalog:'))) {
      catalogReads += 1;
      if (catalogReads === 1) {
        startedFirst();
        await firstGate;
      } else if (catalogReads === 2) {
        startedSecond();
        await secondGate;
      }
    }
    return originalGet(keys);
  };
  fireWatch();
  await startedFirstPromise;
  const settled = context.settled();
  await Promise.resolve();
  await Promise.resolve();
  fireWatch();
  releaseFirst();
  await startedSecondPromise;
  let settledDone = false;
  void settled.then(() => {
    settledDone = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(settledDone).toBe(false);
  releaseSecond();
  await settled;
  expect(settledDone).toBe(true);
});

// FR-KEY-01, FR-KEY-06, TR-24, TR-67: every key hint is watched together.
test('TestSyncWatch_SharedKeys_Watches_AllHintRecords', async () => {
  const area = memoryArea({
    settings: { ...settings, activeModel: { provider: 'opencode-zen', model: 'm1' } },
  });
  const { context, watched } = createContext(area);
  await context.refreshContext();
  expect(watched.at(-1)).toContain('keyHint:opencode');
  expect(watched.at(-1)).toContain('keyHint:gemini');
  expect(watched.at(-1)).toContain('keyHint:vercel');
});

// FR-CACHE-01, FR-CACHE-03, TR-47, TR-71: the watch covers both episode record keys.
test('TestSyncWatch_EpisodeRecords_Watches_TranslationAndCheckpoint', async () => {
  const area = memoryArea({ settings });
  const { context, watched } = createContext(area);
  await context.refreshContext();
  expect(watched.at(-1)).toContain('translation:kakuyomu:101:202');
  expect(watched.at(-1)).toContain('checkpoint:kakuyomu:101:202');
});

// FR-CACHE-07, FR-CACHE-08, TR-28, TR-47: a stored hit returns its stored record and stale state.
test('TestSessionContextSyncStale_StoredHit_Read_ReturnsHit', async () => {
  const area = memoryArea({ settings });
  const record = storedTranslation(episode.sourceFingerprint);
  await createEpisodeStore(area).writeTranslation(record);
  const { context } = createContext(area);
  await expect(context.syncStale()).resolves.toEqual({
    kind: 'hit',
    storedTranslation: record,
    stale: false,
  });
});

// FR-CACHE-08, TR-28, TR-74: a stale stored hit returns the stale flag.
test('TestSessionContextSyncStale_StaleHit_Read_ReturnsStaleHit', async () => {
  const area = memoryArea({ settings });
  const record = storedTranslation('ffffffffffffffff');
  await createEpisodeStore(area).writeTranslation(record);
  const { context } = createContext(area);
  await expect(context.syncStale()).resolves.toEqual({
    kind: 'hit',
    storedTranslation: record,
    stale: true,
  });
});

// FR-CACHE-07, TR-28: an absent stored translation returns a miss.
test('TestSessionContextSyncStale_NoRecord_Read_ReturnsMiss', async () => {
  const area = memoryArea({ settings });
  const { context } = createContext(area);
  await expect(context.syncStale()).resolves.toEqual({ kind: 'miss' });
});

// FR-CACHE-06, TR-47: a watched translation removal reports miss directly without reading the translation.
test('TestSessionContextWatch_TranslationKeyRemoved_Fired_ReportsMiss', async () => {
  const area = memoryArea({ settings });
  const { context, storedReports, fireWatch } = createContext(area);
  await context.refreshContext();
  area.reads.length = 0;
  fireWatch(['translation:kakuyomu:101:202']);
  await context.settled();
  expect(storedReports.at(-1)).toEqual({ kind: 'miss' });
  expect(area.reads).not.toContainEqual(['translation:kakuyomu:101:202']);
});

// FR-CACHE-01, FR-CACHE-03, TR-47, TR-71: a watched checkpoint removal reports miss when no stored translation exists.
test('TestSessionContextWatch_CheckpointKeyRemoved_Fired_ReportsMiss', async () => {
  const area = memoryArea({ settings });
  const { context, storedReports, fireWatch } = createContext(area);
  await context.refreshContext();
  fireWatch(['checkpoint:kakuyomu:101:202']);
  await context.settled();
  expect(storedReports.at(-1)).toEqual({ kind: 'miss' });
});

// FR-CACHE-06, TR-47, TR-71: a checkpoint removal with a stored translation does not report a clear.
test('TestSessionContextWatch_CheckpointKeyRemovedWithStoredTranslation_Fired_DoesNotReportStored', async () => {
  const area = memoryArea({ settings });
  const { context, storedReports, fireWatch } = createContext(area, {
    hasStoredTranslation: () => true,
  });
  await context.refreshContext();
  fireWatch(['checkpoint:kakuyomu:101:202']);
  await context.settled();
  expect(storedReports).toEqual([]);
});

// TR-24, TR-31, TR-71: a watch event with no removed key refreshes context without reporting a stored change.
test('TestSessionContextWatch_NoRemovedKey_Fired_DoesNotReportStored', async () => {
  const area = memoryArea({ settings });
  const { context, storedReports, fireWatch } = createContext(area);
  await context.refreshContext();
  fireWatch([]);
  await context.settled();
  expect(storedReports).toEqual([]);
});
