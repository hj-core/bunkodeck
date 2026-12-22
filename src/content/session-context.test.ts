import { expect, test } from 'vitest';
import type { ModelChoice } from '@/domain/provider';
import { DEFAULT_SETTINGS, type Settings } from '@/domain/settings';
import { StorageError } from '@/domain/storage';
import type { Episode } from '@/domain/translation';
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
  title: '第一話',
  paragraphs: [{ id: '202:0', parts: [{ kind: 'text', text: '一段落目。' }] }],
};

const settings: Settings = {
  version: 2,
  view: 'bilingual',
  activeModel: model,
  defaultStyle: '自訂風格',
};

/** One context over an area, with the watch keys and failures it reported. */
function createContext(area: MemoryArea) {
  const watched: string[][] = [];
  const failures: string[] = [];
  const context = createSessionContext({
    episode,
    settings: createSettingsStore(area),
    catalogs: createCatalogStore(area),
    episodes: createEpisodeStore(area),
    send: () => Promise.resolve({ type: 'ack' }),
    watch: (keys) => {
      watched.push(keys);
      return () => undefined;
    },
    isRunning: () => false,
    reportStorageError: (failure) => {
      if (failure !== null) {
        failures.push(failure.code);
      }
    },
    reportStored: () => undefined,
  });
  return { context, failures, watched };
}

// TR-24: the session watches the catalog, the key hint and the episode record, never the full key.
test('TestTouchesWatchedKey_ChangedKeys_Checked_MatchesWatchedKey', () => {
  const keys = [
    'settings',
    'catalog:kakuyomu:101',
    'keyHint:opencode-go',
    'translation:kakuyomu:101:202',
  ];
  const cases: Array<[string, boolean]> = [
    ['keyHint:opencode-go', true],
    ['settings', true],
    ['catalog:kakuyomu:101', true],
    ['translation:kakuyomu:101:202', true],
    ['key:opencode-go', false],
  ];
  for (const [changed, expected] of cases) {
    expect(touchesWatchedKey(keys, [changed]), changed).toBe(expected);
  }
});

// FR-STOR-01, TR-44: a corrupt settings record is reported, and the catalog watch still binds.
test('TestSessionContextRefresh_CorruptSettings_ReportsFailure_SyncsWatch', async () => {
  const area = memoryArea({ settings: { version: 99 } });
  const { context, failures, watched } = createContext(area);
  await expect(context.refreshContext()).resolves.toBeUndefined();
  expect(failures).toEqual(['corrupt']);
  expect(watched.at(-1)).toContain('catalog:kakuyomu:101');
});

// TR-21, TR-44: a failed settings read is not cached; a saved model is read on the next call.
test('TestSessionContextActiveModel_FailedThenSaved_Read_Retries', async () => {
  const area = memoryArea({ settings: { version: 99 } });
  const { context } = createContext(area);
  await expect(context.activeModel()).rejects.toBeInstanceOf(StorageError);
  await area.set({ settings });
  await expect(context.activeModel()).resolves.toEqual(model);
});

// TR-21: an unconfigured model is not cached; a later saved model reaches the tab.
test('TestSessionContextActiveModel_NullThenSaved_Read_ReReads', async () => {
  const area = memoryArea();
  const { context } = createContext(area);
  await expect(context.activeModel()).resolves.toBeNull();
  await area.set({ settings });
  await expect(context.activeModel()).resolves.toEqual(model);
});

// FR-CAT-06: a failed settings read falls back to the shipped default style.
test('TestSessionContextDefaultStyle_CorruptSettings_Read_ShippedStyle', async () => {
  const area = memoryArea({ settings: { version: 99 } });
  const { context } = createContext(area);
  await expect(context.defaultStyle()).resolves.toBe(DEFAULT_SETTINGS.defaultStyle);
});

// TR-24, TR-44: a corrupt catalog is reported, and the watch still binds.
test('TestSessionContextRefresh_CorruptCatalog_ReportsFailure_SyncsWatch', async () => {
  const area = memoryArea({ settings, 'catalog:kakuyomu:101': { version: 99 } });
  const { context, failures, watched } = createContext(area);
  await expect(context.refreshContext()).resolves.toBeUndefined();
  expect(failures).toEqual(['corrupt']);
  expect(watched.at(-1)).toContain('catalog:kakuyomu:101');
});

// TR-21: a model set while a settings read is pending is kept when it settles null.
test('TestSessionContextActiveModel_ModelSetDuringPendingNull_Read_KeepsSetModel', async () => {
  const area = memoryArea();
  const { context } = createContext(area);
  const pending = context.activeModel();
  context.setModel(model);
  await pending;
  await expect(context.activeModel()).resolves.toEqual(model);
});

// TR-21: a model set while a settings read is pending is kept when it fails.
test('TestSessionContextActiveModel_ModelSetDuringPendingFailure_Read_KeepsSetModel', async () => {
  const area = memoryArea({ settings: { version: 99 } });
  const { context } = createContext(area);
  const pending = context.activeModel();
  context.setModel(model);
  await expect(pending).rejects.toBeInstanceOf(StorageError);
  await expect(context.activeModel()).resolves.toEqual(model);
});
