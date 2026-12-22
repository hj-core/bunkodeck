import { expect, test } from 'vitest';
import type { ModelChoice } from '@/domain/provider';
import { StorageError } from '@/domain/storage';
import type { Episode } from '@/domain/translation';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { memoryArea } from '@/storage/memory-area.fixture';
import { createSessionRunner, type RunnerDeps } from './session-run';

const episode: Episode = {
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  title: '第一話',
  paragraphs: [{ id: '202:0', parts: [{ kind: 'text', text: '一段落目。' }] }],
};

const model: ModelChoice = { provider: 'opencode-go', model: 'm1' };

/** Runner dependencies over one memory area, with the given overrides. */
function createDeps(overrides: Partial<RunnerDeps> = {}): RunnerDeps {
  const area = memoryArea();
  return {
    episode,
    catalogs: createCatalogStore(area),
    episodes: createEpisodeStore(area),
    send: () =>
      Promise.resolve({
        type: 'batch',
        requestId: 'r1',
        translations: [{ id: '202:0', text: '訳' }],
      }),
    view: {
      showParagraph: () => undefined,
      showProgress: () => undefined,
      showRefused: () => undefined,
      showStale: () => undefined,
      showError: () => undefined,
      showStorageError: () => undefined,
    },
    activeModel: () => Promise.resolve(model),
    keyPresent: () => true,
    refreshContext: () => Promise.resolve(),
    defaultStyle: () => Promise.resolve(null),
    syncStale: () => Promise.resolve(),
    syncBadge: () => undefined,
    reportStorageError: () => undefined,
    reportContextError: () => undefined,
    reportError: () => undefined,
    resetRun: () => undefined,
    now: () => 0,
    ...overrides,
  };
}

/** Lets queued work reach its next await. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// TR-45: a start while the finished run is still writing is ignored.
test('TestSessionRunnerStart_WhileFinishing_Started_Ignored', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: string[] = [];
  const runner = createSessionRunner(
    createDeps({
      activeModel: () => Promise.resolve(null),
      send: (request) => {
        sent.push(request.type);
        return Promise.resolve({ type: 'ack' });
      },
      syncStale: () => gate,
    }),
  );
  const first = runner.startRun('run');
  await flush();
  const second = runner.startRun('run');
  release();
  await Promise.all([first, second]);
  expect(sent.filter((type) => type === 'openOptions')).toHaveLength(1);
});

// TR-44: a stored-translation read failure at finish is reported on the context line.
test('TestSessionRunnerStart_StoredReadFails_Finished_ReportsContext', async () => {
  const contextFailures: string[] = [];
  const runFailures: string[] = [];
  const runner = createSessionRunner(
    createDeps({
      syncStale: () =>
        Promise.reject(new StorageError('corrupt', 'translation:kakuyomu:101:202', 'bad')),
      reportContextError: (failure) => contextFailures.push(failure.code),
      reportStorageError: (failure) => runFailures.push(failure.code),
    }),
  );
  await runner.startRun('run');
  expect(contextFailures).toEqual(['corrupt']);
  expect(runFailures).toEqual([]);
});
