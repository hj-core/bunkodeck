import { expect, test } from 'vitest';
import type { Catalog } from '@/domain/catalog';
import { type Failure, StorageError } from '@/domain/failure';
import type { ModelChoice } from '@/domain/provider';
import { type Episode, episodeRecordKey, type StoredTranslation } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { shapeEpisode } from '@/pipeline/episode';
import { createCatalogStore } from '@/storage/catalogs';
import { createEpisodeStore } from '@/storage/episodes';
import { type MemoryArea, memoryArea } from '@/storage/memory-area.fixture';
import type { RunDeps, RunView } from './run';
import { injectStored, runEpisode } from './run';

const model: ModelChoice = { provider: 'opencode-go', model: 'm1' };
const titleId = '202:title';
const titleTranslation = { id: titleId, text: '訳-202:title' };

const episode: Episode = {
  site: 'kakuyomu',
  workId: '101',
  episodeId: '202',
  workTitle: '作品名',
  episodeTitle: { id: '202:title', section: 'title', text: '第一話' },
  preface: [],
  body: [
    { id: '202:body:0', section: 'body', text: '一段落目。' },
    { id: '202:body:1', section: 'body', text: '二段落目。' },
  ],
  afterword: [],
  sourceFingerprint: '0123456789abcdef',
};

/** One blank source paragraph after a non-blank paragraph. */
const blankEpisode: Episode = {
  ...episode,
  body: [
    { id: '202:body:0', section: 'body', text: '一段落目。' },
    { id: '202:body:1', section: 'body', text: '' },
  ],
};

// 61 characters each, so 21 paragraphs span 2 batches under the 1200 budget.
const longEpisode: Episode = {
  ...episode,
  body: Array.from({ length: 21 }, (_, index) => {
    const lead = `段落${index}。`;
    return {
      id: `202:body:${index}`,
      section: 'body' as const,
      text: lead + 'あ'.repeat(61 - lead.length),
    };
  }),
};

/** 3 paragraphs longer than the batch budget, so each is its own batch. */
const threeBatchEpisode: Episode = {
  ...episode,
  body: Array.from({ length: 3 }, (_, index) => ({
    id: `202:body:${index}`,
    section: 'body' as const,
    text: 'あ'.repeat(1201),
  })),
};

/** 5 paragraphs longer than the batch budget, so each is its own batch. */
const fiveBatchEpisode: Episode = {
  ...episode,
  body: Array.from({ length: 5 }, (_, index) => ({
    id: `202:body:${index}`,
    section: 'body' as const,
    text: 'あ'.repeat(1201),
  })),
};

/** One episode with a preface, a body paragraph and an afterword. */
const sectionEpisode: Episode = {
  ...episode,
  preface: [{ id: '202:preface:0', section: 'preface', text: '前書き。' }],
  body: [{ id: '202:body:0', section: 'body', text: '本文。' }],
  afterword: [{ id: '202:afterword:0', section: 'afterword', text: '後書き。' }],
};

/** One deferred value, for controlling when a fake worker replies. */
interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

/** Creates a promise with its resolve function. */
function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Waits for a test condition across microtasks and timers. */
async function waitUntil(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('condition not met');
}

/** A record of one episode, as the stores hold it, with a translated title. */
function storedTranslation(ids: string[], fingerprint: string | null): StoredTranslation {
  return {
    version: 5,
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
    translatedBy: model,
    episodeTitle: titleTranslation.text,
    paragraphs: ids.map((id) => ({ id, text: `訳-${id}` })),
    sourceFingerprint: fingerprint,
    updatedAtMs: 1,
  };
}

/** A batch reply carrying one translation per ID, with the title in the first batch. */
function batchReply(requestId: string, ids: string[]): WorkerReply {
  const allIds = requestId.endsWith(':0') && !ids.includes(titleId) ? [titleId, ...ids] : ids;
  return {
    type: 'batch',
    requestId,
    translations: allIds.map((id) => ({ id, text: `訳-${id}` })),
  };
}

/** A view that records what it was shown. */
interface RecordingView extends RunView {
  shown: string[];
  shownTexts: string[];
  progressLog: string[];
  refusedIds: string[];
  staleCount: number;
  errors: string[];
  storageErrors: string[];
  failures: Failure[];
}

function recordingView(): RecordingView {
  const shown: string[] = [];
  const shownTexts: string[] = [];
  const progressLog: string[] = [];
  const refusedIds: string[] = [];
  let staleCount = 0;
  const errors: string[] = [];
  const storageErrors: string[] = [];
  const failures: Failure[] = [];
  return {
    shown,
    shownTexts,
    progressLog,
    refusedIds,
    get staleCount() {
      return staleCount;
    },
    errors,
    storageErrors,
    failures,
    showTranslation(value) {
      shown.push(value.id);
      shownTexts.push(value.text);
    },
    showProgress(done, total) {
      progressLog.push(`${done}/${total}`);
    },
    showRefused(id) {
      refusedIds.push(id);
    },
    showStale() {
      staleCount += 1;
    },
    showFailure(failure: Failure) {
      failures.push(failure);
      if (failure.cause.source === 'provider') {
        errors.push(failure.cause.code);
      } else {
        storageErrors.push(failure.cause.code);
      }
    },
  };
}

/** One run over an in-memory area with a queue of replies. */
interface Harness {
  area: MemoryArea;
  runDeps: RunDeps;
  view: RecordingView;
  requests: WorkerRequest[];
  replies: WorkerReply[];
}

function createHarness(initial: Record<string, unknown> = {}): Harness {
  const area = memoryArea(initial);
  const view = recordingView();
  const requests: WorkerRequest[] = [];
  const replies: WorkerReply[] = [];
  const runDeps: RunDeps = {
    catalogs: createCatalogStore(area),
    episodes: createEpisodeStore(area),
    send(request) {
      requests.push(request);
      if (request.type === 'cancel') {
        return Promise.resolve({ type: 'cancelled', requestId: request.requestId });
      }
      const reply = replies.shift();
      return reply === undefined ? Promise.reject(new Error('no reply')) : Promise.resolve(reply);
    },
    view,
    activeModel: model,
    defaultStyle: null,
    mode: 'run',
    now: () => 1000,
    newRunToken: () => 'run1',
  };
  return { area, runDeps, view, requests, replies };
}

/** Routes batch replies through pending promises the test resolves explicitly. */
function controlledSend(harness: Harness): Map<string, Deferred<WorkerReply>> {
  const pending = new Map<string, Deferred<WorkerReply>>();
  harness.runDeps.send = (request) => {
    harness.requests.push(request);
    if (request.type === 'cancel') {
      pending.get(request.requestId)?.resolve({
        type: 'failure',
        requestId: request.requestId,
        failure: { concept: 'translation', cause: { source: 'provider', code: 'provider' } },
      });
      return Promise.resolve({ type: 'cancelled', requestId: request.requestId });
    }
    if (request.type === 'translateBatch') {
      const waiter = deferred<WorkerReply>();
      pending.set(request.requestId, waiter);
      return waiter.promise;
    }
    return Promise.reject(new Error(`unexpected request ${request.type}`));
  };
  return pending;
}

/** The request IDs of the translation requests sent so far. */
function translateRequests(harness: Harness): string[] {
  return harness.requests.flatMap((request) =>
    request.type === 'translateBatch' ? [request.requestId] : [],
  );
}

/** The prompt of a batch request. */
function promptOf(request: WorkerRequest | undefined): string {
  if (request?.type !== 'translateBatch') {
    throw new Error('expected a batch request');
  }
  return request.messages[0]?.content ?? '';
}

// TR-44, TR-54: a failure reply stops the run and is shown, not a provider error.
test('TestRunEpisode_StorageErrorReply_Shown_Stopped', async () => {
  const harness = createHarness();
  harness.replies.push({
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
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.storageErrors).toEqual(['quota']);
  expect(harness.view.errors).toEqual([]);
  expect([...harness.area.values.keys()]).toEqual([]);
});

// FR-CACHE-07, TR-28: a stored hit is injected without a request.
test('TestRunEpisode_StoredHit_Injected_NoRequest', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation(
    storedTranslation(['202:body:0', '202:body:1'], episode.sourceFingerprint),
  );
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.view.progressLog).toEqual(['3/3']);
  expect(harness.requests).toEqual([]);
});

// FR-CACHE-02, FR-CACHE-08, TR-28, TR-74: a stored hit from an earlier source is injected with the stale hint.
test('TestRunEpisode_StoredHitWithOlderSource_Injected_StaleHint', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation(
    storedTranslation(['202:body:0'], 'ffffffffffffffff'),
  );
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0']);
  expect(harness.view.staleCount).toBe(1);
  expect(harness.requests).toEqual([]);
});

// FR-TRANS-11, TR-93, TR-94, TR-95, TR-96: prompt text is trimmed and stored text restores the source prefix.
test('TestRunEpisode_IndentedParagraphs_Stored_IndentationRestoredAndPromptTrimmed', async () => {
  const indentedEpisode: Episode = {
    ...episode,
    body: [
      { id: '202:body:0', section: 'body', text: '　一段落目。' },
      { id: '202:body:1', section: 'body', text: ' 二段落目。' },
    ],
  };
  const harness = createHarness();
  harness.replies.push({
    type: 'batch',
    requestId: 'run1:0',
    translations: [
      { id: '202:title', text: ' 訳題 ' },
      { id: '202:body:0', text: '　訳-0 ' },
      { id: '202:body:1', text: ' 訳-1' },
    ],
  });
  await runEpisode(indentedEpisode, harness.runDeps);
  const prompt = promptOf(harness.requests[0]);
  const marker = '## Items to translate\n';
  expect(prompt.slice(prompt.indexOf(marker))).toBe(
    `${marker}[202:title] 第一話\n[202:body:0] 一段落目。\n[202:body:1] 二段落目。`,
  );
  const key = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const stored = await harness.runDeps.episodes.readTranslation(key);
  expect(stored?.episodeTitle).toBe('訳題');
  expect(stored?.paragraphs).toEqual([
    { id: '202:body:0', text: '　訳-0' },
    { id: '202:body:1', text: ' 訳-1' },
  ]);
  expect(harness.view.shownTexts).toEqual(['訳題', '　訳-0', ' 訳-1']);
});

// TR-96: an old stored translation without indentation is shown and kept as stored.
test('TestRunEpisode_OldStoredWithoutIndentation_Injected_KeptUnchanged', async () => {
  const indentedEpisode: Episode = {
    ...episode,
    body: [
      { id: '202:body:0', section: 'body', text: '　一段落目。' },
      { id: '202:body:1', section: 'body', text: '二段落目。' },
    ],
  };
  const stored = storedTranslation(['202:body:0', '202:body:1'], episode.sourceFingerprint);
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation(stored);
  await runEpisode(indentedEpisode, harness.runDeps);
  expect(harness.view.shownTexts).toEqual(['訳-202:title', '訳-202:body:0', '訳-202:body:1']);
  const key = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readTranslation(key)).resolves.toEqual(stored);
});

// FR-TRANS-11, TR-96: a new checkpoint carries the restored leading indentation.
test('TestRunEpisode_IndentedCheckpoint_Written_IncludesRestoredIndentation', async () => {
  const indentedEpisode: Episode = {
    ...longEpisode,
    body: longEpisode.body.map((paragraph, index) =>
      index === 0 ? { ...paragraph, text: `　${paragraph.text}` } : paragraph,
    ),
  };
  const harness = createHarness();
  const store = createEpisodeStore(harness.area);
  const writes: StoredTranslation[] = [];
  harness.runDeps.episodes = {
    ...store,
    async writeCheckpoint(record) {
      writes.push(record);
      await store.writeCheckpoint(record);
    },
  };
  const pending = controlledSend(harness);
  const running = runEpisode(indentedEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);
  pending.get('run1:0')?.resolve(
    batchReply(
      'run1:0',
      indentedEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
  );
  await waitUntil(() => writes.length === 1);
  expect(writes[0]?.paragraphs[0]).toEqual({ id: '202:body:0', text: '　訳-202:body:0' });
  pending.get('run1:1')?.resolve(batchReply('run1:1', ['202:body:20']));
  await running;
});

// TR-43, TR-107: a long episode starts two batches in flight.
test('TestRunEpisode_LongEpisode_Started_TwoBatchesInFlight', async () => {
  const harness = createHarness();
  const pending = controlledSend(harness);
  const running = runEpisode(longEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);
  expect(harness.requests).toHaveLength(2);
  expect(harness.requests[0]).toMatchObject({ type: 'translateBatch', requestId: 'run1:0' });
  expect(harness.requests[1]).toMatchObject({ type: 'translateBatch', requestId: 'run1:1' });
  pending.get('run1:0')?.resolve(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
  );
  pending.get('run1:1')?.resolve(batchReply('run1:1', ['202:body:20']));
  await running;
  expect(harness.view.shown).toHaveLength(22);
});

// TR-43, TR-71: an out-of-order batch waits for the leading prefix, then starts the next batch.
test('TestRunEpisode_SecondBatchFirst_Completed_NextStartsAfterFirst', async () => {
  const harness = createHarness();
  const pending = controlledSend(harness);
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const running = runEpisode(threeBatchEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1']);

  pending.get('run1:1')?.resolve(batchReply('run1:1', ['202:body:1']));
  await waitUntil(() => harness.view.shown.length === 1);
  expect(harness.view.shown).toEqual(['202:body:1']);
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1']);
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();

  pending.get('run1:0')?.resolve(batchReply('run1:0', ['202:body:0']));
  await waitUntil(() => translateRequests(harness).includes('run1:2'));
  const checkpoint = await harness.runDeps.episodes.readCheckpoint(checkpointKey);
  expect(checkpoint?.paragraphs.map((paragraph) => paragraph.id)).toEqual([
    '202:body:0',
    '202:body:1',
  ]);

  pending.get('run1:2')?.resolve(batchReply('run1:2', ['202:body:2']));
  await running;
  expect(harness.view.shown).toEqual(['202:body:1', '202:title', '202:body:0', '202:body:2']);
  expect(harness.view.progressLog).toEqual(['0/4', '1/4', '3/4', '4/4']);
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const stored = await harness.runDeps.episodes.readTranslation(translationKey);
  expect(stored?.paragraphs.map((paragraph) => paragraph.id)).toEqual([
    '202:body:0',
    '202:body:1',
    '202:body:2',
  ]);
});

// TR-43: the ordered gap + 2 window never exceeds two batches in flight.
test('TestRunEpisode_FiveBatches_Started_WindowAdvancesInOrder', async () => {
  const harness = createHarness();
  const pending = controlledSend(harness);
  const running = runEpisode(fiveBatchEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1']);

  pending.get('run1:0')?.resolve(batchReply('run1:0', ['202:body:0']));
  await waitUntil(() => translateRequests(harness).includes('run1:2'));
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1', 'run1:2']);

  pending.get('run1:1')?.resolve(batchReply('run1:1', ['202:body:1']));
  await waitUntil(() => translateRequests(harness).includes('run1:3'));
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1', 'run1:2', 'run1:3']);

  pending.get('run1:2')?.resolve(batchReply('run1:2', ['202:body:2']));
  await waitUntil(() => translateRequests(harness).includes('run1:4'));
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1', 'run1:2', 'run1:3', 'run1:4']);

  pending.get('run1:3')?.resolve(batchReply('run1:3', ['202:body:3']));
  pending.get('run1:4')?.resolve(batchReply('run1:4', ['202:body:4']));
  await running;
  expect(harness.view.shown).toHaveLength(6);
});

// FR-TRANS-05, TR-17, TR-43: a follow-up keeps its slot, and the window waits for the prefix.
test('TestRunEpisode_FollowUpPending_Run_NextBatchWaits', async () => {
  const harness = createHarness();
  const pending = controlledSend(harness);
  const running = runEpisode(threeBatchEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);

  pending.get('run1:1')?.resolve(batchReply('run1:1', ['202:body:1']));
  await waitUntil(() => harness.view.shown.length === 1);
  pending.get('run1:0')?.resolve(batchReply('run1:0', []));
  await waitUntil(() => translateRequests(harness).includes('run1:0:f1'));
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1', 'run1:0:f1']);

  pending.get('run1:0:f1')?.resolve(batchReply('run1:0:f1', ['202:body:0']));
  await waitUntil(() => translateRequests(harness).includes('run1:2'));
  pending.get('run1:2')?.resolve(batchReply('run1:2', ['202:body:2']));
  await running;
  expect(harness.view.shown).toEqual(['202:body:1', '202:title', '202:body:0', '202:body:2']);
});

// FR-TRANS-05, TR-17: a missing ID is followed up once, with only that ID.
test('TestRunEpisode_MissingID_FollowedUp_Once', async () => {
  const harness = createHarness();
  harness.replies.push(
    batchReply('run1:0', ['202:body:0']),
    batchReply('run1:0:f1', ['202:body:1']),
  );
  await runEpisode(episode, harness.runDeps);
  expect(harness.requests).toHaveLength(2);
  expect(harness.requests[1]).toMatchObject({ type: 'translateBatch', requestId: 'run1:0:f1' });
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
});

// TR-07: two runs of the same episode use distinct request IDs.
test('TestRunEpisode_SecondRun_Started_UsesDistinctRequestID', async () => {
  const harness = createHarness();
  let token = 'run-a';
  harness.runDeps.newRunToken = () => token;
  harness.replies.push(batchReply('run-a:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  token = 'run-b';
  harness.runDeps.mode = 'refresh';
  harness.replies.push(batchReply('run-b:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  const ids = harness.requests.flatMap((request) =>
    request.type === 'translateBatch' ? [request.requestId] : [],
  );
  expect(ids).toEqual(['run-a:0', 'run-b:0']);
});

// FR-ERR-02, FR-ERR-03, TR-43, TR-60, TR-83: a refused batch marks its items, cancels its sibling and starts no later batch.
test('TestRunEpisode_RefusedBatch_Marked_SiblingCancelled', async () => {
  const harness = createHarness();
  const pending = controlledSend(harness);
  const running = runEpisode(threeBatchEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);

  pending.get('run1:0')?.resolve({
    type: 'failure',
    requestId: 'run1:0',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'refused' } },
  });
  await waitUntil(() =>
    harness.requests.some((request) => request.type === 'cancel' && request.requestId === 'run1:1'),
  );
  await running;
  expect(harness.view.refusedIds).toEqual(['202:title', '202:body:0']);
  expect(harness.view.shown).toEqual([]);
  expect(harness.view.errors).toEqual([]);
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1']);
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
});

// TR-08, TR-26, TR-71: a checkpoint is written when the leading prefix advances.
test('TestRunEpisode_FirstBatchCompleted_Checkpoint_Written', async () => {
  const harness = createHarness();
  const store = createEpisodeStore(harness.area);
  const writes: StoredTranslation[] = [];
  harness.runDeps.episodes = {
    ...store,
    async writeCheckpoint(record) {
      writes.push(record);
      await store.writeCheckpoint(record);
    },
  };
  const pending = controlledSend(harness);
  const running = runEpisode(longEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);
  pending.get('run1:0')?.resolve(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
  );
  await waitUntil(() => writes.length === 1);
  expect(writes[0]?.paragraphs).toHaveLength(20);
  expect(writes[0]?.episodeTitle).toBe('訳-202:title');
  pending.get('run1:1')?.resolve(batchReply('run1:1', ['202:body:20']));
  await running;
  expect(writes.map((write) => write.paragraphs.length)).toEqual([20]);
  expect(writes[0]?.paragraphs.at(0)).toEqual({ id: '202:body:0', text: '訳-202:body:0' });
});

// TR-26, TR-71, TR-72: a matching checkpoint resumes and skips its items.
test('TestRunEpisode_MatchingCheckpoint_Resumed_SkipsTranslated', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeCheckpoint(
    storedTranslation(['202:body:0'], episode.sourceFingerprint),
  );
  harness.replies.push(batchReply('run1:0', ['202:body:1']));
  await runEpisode(episode, harness.runDeps);
  expect(harness.requests).toHaveLength(1);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toContain('[202:body:1]');
  expect(prompt).not.toContain('[202:body:0]');
  expect(prompt).not.toContain('[202:title]');
});

// TR-72, TR-28: a matching checkpoint with a missing title resumes no paragraph prefix.
test('TestRunEpisode_CheckpointWithoutTitle_Started_RetranslatesWholePrefix', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeCheckpoint({
    ...storedTranslation(['202:body:0'], episode.sourceFingerprint),
    episodeTitle: '',
  });
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.view.progressLog).toEqual(['0/3', '3/3']);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toContain('[202:title] 第一話');
  expect(prompt).toContain('[202:body:0]');
  expect(prompt).toContain('[202:body:1]');
});

// TR-26, TR-72: a checkpoint matches the fingerprint computed from raw parts.
test('TestRunEpisode_ShapedRawEpisode_MatchingCheckpoint_Resumed', async () => {
  const shaped = shapeEpisode({
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
    workTitle: [{ kind: 'text', text: '作品名' }],
    episodeTitle: {
      id: '202:title',
      section: 'title',
      parts: [{ kind: 'text', text: '第一話' }],
    },
    preface: [],
    body: [
      {
        id: '202:body:0',
        section: 'body',
        parts: [{ kind: 'text', text: '一段落目。' }],
      },
      {
        id: '202:body:1',
        section: 'body',
        parts: [{ kind: 'text', text: '二段落目。' }],
      },
    ],
    afterword: [],
  });
  const harness = createHarness();
  await harness.runDeps.episodes.writeCheckpoint(
    storedTranslation(['202:body:0'], shaped.sourceFingerprint),
  );
  harness.replies.push(batchReply('run1:0', ['202:body:1']));
  await runEpisode(shaped, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
});

// TR-57, TR-72: the first unit after a resume keeps the translated prefix as context.
test('TestRunEpisode_ResumedFirstUnit_Context_HasPrefix', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeCheckpoint(
    storedTranslation(['202:body:0'], episode.sourceFingerprint),
  );
  harness.replies.push(batchReply('run1:0', ['202:body:1']));
  await runEpisode(episode, harness.runDeps);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toContain('一段落目。');
  expect(prompt).not.toContain('[202:body:0]');
});

// TR-26, TR-71, TR-72: a checkpoint with a hole resumes only its prefix, and the rest stays the suffix.
test('TestRunEpisode_CheckpointWithHole_Resumed_PrefixOnly', async () => {
  const harness = createHarness();
  const four: Episode = {
    ...episode,
    body: Array.from({ length: 4 }, (_, index) => ({
      id: `202:body:${index}`,
      section: 'body' as const,
      text: `段落${index}。`,
    })),
  };
  await harness.runDeps.episodes.writeCheckpoint({
    ...storedTranslation(['202:body:0', '202:body:2'], four.sourceFingerprint),
    paragraphs: [
      { id: '202:body:0', text: '訳-202:body:0' },
      { id: '202:body:2', text: '訳-202:body:2' },
    ],
  });
  harness.replies.push(batchReply('run1:0', ['202:body:1', '202:body:2', '202:body:3']));
  await runEpisode(four, harness.runDeps);
  expect(harness.view.shown).toEqual([
    '202:title',
    '202:body:0',
    '202:body:1',
    '202:body:2',
    '202:body:3',
  ]);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toContain('[202:body:1]');
  expect(prompt).toContain('[202:body:2]');
  expect(prompt).toContain('[202:body:3]');
  expect(prompt).toContain('段落0。');
  expect(prompt).not.toContain('[202:body:0]');
});

// TR-26, TR-60, TR-71: a checkpoint never holds a hole, so a refused prefix stores nothing.
test('TestRunEpisode_RefusedFirstBatch_Checkpoint_HoldsNoHole', async () => {
  const harness = createHarness();
  harness.replies.push(
    {
      type: 'failure',
      requestId: 'run1:0',
      failure: { concept: 'translation', cause: { source: 'provider', code: 'refused' } },
    },
    batchReply('run1:1', ['202:body:20']),
  );
  await runEpisode(longEpisode, harness.runDeps);
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
});

// TR-26, TR-71, TR-83: an incomplete batch leaves the earlier complete-batch checkpoint intact.
test('TestRunEpisode_IncompleteSecondBatch_Checkpoint_KeepsLeadingBatches', async () => {
  const harness = createHarness();
  harness.replies.push(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
    batchReply('run1:1', []),
    batchReply('run1:1:f1', []),
  );
  await runEpisode(longEpisode, harness.runDeps);
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const checkpoint = await harness.runDeps.episodes.readCheckpoint(checkpointKey);
  expect(checkpoint?.paragraphs).toHaveLength(20);
  expect(checkpoint?.paragraphs.at(-1)?.id).toBe('202:body:19');
});

// TR-17, TR-43, TR-83: an incomplete batch reports the error, cancels its sibling and starts no later batch.
test('TestRunEpisode_PartialBatch_Reported_SiblingCancelled', async () => {
  const harness = createHarness();
  const pending = controlledSend(harness);
  const running = runEpisode(threeBatchEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);

  pending.get('run1:0')?.resolve(batchReply('run1:0', []));
  await waitUntil(() => translateRequests(harness).includes('run1:0:f1'));
  pending.get('run1:0:f1')?.resolve(batchReply('run1:0:f1', []));
  await waitUntil(() =>
    harness.requests.some((request) => request.type === 'cancel' && request.requestId === 'run1:1'),
  );
  await running;
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1', 'run1:0:f1']);
  expect(harness.view.errors).toEqual(['provider']);
  expect(harness.view.shown).toEqual([]);
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readTranslation(translationKey)).resolves.toBeNull();
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
});

// TR-26, TR-72: a checkpoint of another site is not resumed, because its key misses.
test('TestRunEpisode_CheckpointOfAnotherSite_NotResumed_AllTranslated', async () => {
  const harness = createHarness();
  const checkpoint: StoredTranslation = {
    ...storedTranslation(['202:body:0'], episode.sourceFingerprint),
    site: 'narou',
  };
  await harness.runDeps.episodes.writeCheckpoint(checkpoint);
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toContain('[202:body:0]');
  expect(prompt).toContain('[202:body:1]');
});

// TR-26, TR-72: a checkpoint from another source is discarded and everything is translated.
test('TestRunEpisode_MismatchedCheckpoint_Discarded_AllTranslated', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeCheckpoint(
    storedTranslation(['202:body:0'], 'ffffffffffffffff'),
  );
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toContain('[202:body:0]');
  expect(prompt).toContain('[202:body:1]');
});

// FR-CACHE-01, FR-CACHE-07, TR-26, TR-72, TR-73: completion stores the translation, deletes the checkpoint and is a hit next time.
test('TestRunEpisode_Completed_Stored_CheckpointDeleted', async () => {
  const harness = createHarness();
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readTranslation(translationKey)).resolves.toMatchObject({
    paragraphs: [{ id: '202:body:0' }, { id: '202:body:1' }],
  });
  harness.view.shown.length = 0;
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.requests).toHaveLength(1);
});

// FR-CACHE-01, TR-73: a completed run reports that it stored the translation.
test('TestRunEpisode_Completed_Resolved_ReturnsStoredTrue', async () => {
  const harness = createHarness();
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await expect(runEpisode(episode, harness.runDeps)).resolves.toBe(true);
});

// FR-CACHE-07, TR-28: a stored hit does not write and reports not stored.
test('TestRunEpisode_StoredHit_Resolved_ReturnsStoredFalse', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation(
    storedTranslation(['202:body:0', '202:body:1'], episode.sourceFingerprint),
  );
  await expect(runEpisode(episode, harness.runDeps)).resolves.toBe(false);
});

// FR-CACHE-04: refresh re-runs a stored hit.
test('TestRunEpisode_Refresh_StoredHit_Reruns', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation(
    storedTranslation(['202:body:0', '202:body:1'], episode.sourceFingerprint),
  );
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, { ...harness.runDeps, mode: 'refresh' });
  expect(harness.requests).toHaveLength(1);
});

// FR-CACHE-04, TR-08, TR-71, TR-73, TR-83: a stopped refresh writes no checkpoint.
test('TestRunEpisode_RefreshStopped_Finished_NoCheckpoint', async () => {
  const harness = createHarness();
  const controller = new AbortController();
  harness.runDeps = { ...harness.runDeps, mode: 'refresh', signal: controller.signal };
  const pending = controlledSend(harness);
  const running = runEpisode(longEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);
  pending.get('run1:0')?.resolve(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
  );
  await waitUntil(() => harness.view.shown.length === 21);
  controller.abort();
  await running;
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
});

// FR-CACHE-04, TR-08, TR-71, TR-73, TR-83: a failed refresh writes no checkpoint.
test('TestRunEpisode_RefreshFailed_Finished_NoCheckpoint', async () => {
  const harness = createHarness();
  harness.runDeps = { ...harness.runDeps, mode: 'refresh' };
  const pending = controlledSend(harness);
  const running = runEpisode(longEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);
  pending.get('run1:0')?.resolve(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
  );
  await waitUntil(() => harness.view.shown.length === 21);
  pending.get('run1:1')?.resolve({
    type: 'failure',
    requestId: 'run1:1',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'refused' } },
  });
  await running;
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
});

// FR-CACHE-01, FR-CACHE-04, TR-26, TR-71, TR-73: a completed refresh writes the translation and deletes a prior checkpoint without a checkpoint write.
test('TestRunEpisode_RefreshCompleted_Finished_NoIntermediateCheckpoint', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeCheckpoint(
    storedTranslation(['202:body:0'], episode.sourceFingerprint),
  );
  const store = createEpisodeStore(harness.area);
  const operations: string[] = [];
  harness.runDeps = {
    ...harness.runDeps,
    mode: 'refresh',
    episodes: {
      ...store,
      async writeCheckpoint(record) {
        operations.push('checkpoint');
        await store.writeCheckpoint(record);
      },
      async writeTranslation(record) {
        operations.push('translation');
        await store.writeTranslation(record);
      },
      async deleteCheckpoint(key) {
        operations.push('deleteCheckpoint');
        await store.deleteCheckpoint(key);
      },
    },
  };
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  expect(operations).toEqual(['translation', 'deleteCheckpoint']);
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readTranslation(translationKey)).resolves.toMatchObject({
    paragraphs: [{ id: '202:body:0' }, { id: '202:body:1' }],
  });
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
});

// TR-26, TR-71, TR-73: a normal completion writes no transient full-episode checkpoint.
test('TestRunEpisode_NormalCompleted_Finished_NoFullCheckpoint', async () => {
  const harness = createHarness();
  const store = createEpisodeStore(harness.area);
  const operations: string[] = [];
  harness.runDeps.episodes = {
    ...store,
    async writeCheckpoint(record) {
      operations.push('checkpoint');
      await store.writeCheckpoint(record);
    },
    async writeTranslation(record) {
      operations.push('translation');
      await store.writeTranslation(record);
    },
    async deleteCheckpoint(key) {
      operations.push('deleteCheckpoint');
      await store.deleteCheckpoint(key);
    },
  };
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  expect(operations).toEqual(['translation', 'deleteCheckpoint']);
});

// FR-STOR-01, FR-CACHE-01, TR-44, TR-136: a corrupt stored translation is treated as absent and replaced on completion.
test('TestRunEpisode_CorruptTranslation_Continued_Replaced', async () => {
  const translationKey = 'translation:kakuyomu:101:202';
  const harness = createHarness({ [translationKey]: { version: 2 } });
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.view.storageErrors).toEqual(['corrupt']);
  const stored = harness.area.values.get(translationKey) as StoredTranslation;
  expect(stored.version).toBe(5);
  expect(stored.episodeTitle).toBe('訳-202:title');
  expect(stored.paragraphs.map((paragraph) => paragraph.id)).toEqual(['202:body:0', '202:body:1']);
});

// FR-STOR-01, FR-STOR-07, TR-44, TR-136: a failed run leaves a corrupt stored translation untouched.
test('TestRunEpisode_CorruptTranslation_Failed_Kept', async () => {
  const translationKey = 'translation:kakuyomu:101:202';
  const corrupt = { version: 2 };
  const harness = createHarness({ [translationKey]: corrupt });
  harness.replies.push({
    type: 'failure',
    requestId: 'run1:0',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'refused' } },
  });
  await runEpisode(episode, harness.runDeps);
  expect(translateRequests(harness)).toEqual(['run1:0']);
  expect(harness.view.storageErrors).toEqual(['corrupt']);
  expect(harness.area.values.get(translationKey)).toEqual(corrupt);
});

// FR-STOR-01, FR-CACHE-01, TR-44, TR-73, TR-136: a corrupt checkpoint is treated as absent and removed on completion.
test('TestRunEpisode_CorruptCheckpoint_Continued_Deleted', async () => {
  const checkpointKey = 'checkpoint:kakuyomu:101:202';
  const translationKey = 'translation:kakuyomu:101:202';
  const harness = createHarness({ [checkpointKey]: { version: 2 } });
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.view.storageErrors).toEqual(['corrupt']);
  expect(harness.area.values.has(checkpointKey)).toBe(false);
  const stored = harness.area.values.get(translationKey) as StoredTranslation;
  expect(stored.paragraphs.map((paragraph) => paragraph.id)).toEqual(['202:body:0', '202:body:1']);
});

// FR-STOR-01, FR-STOR-07, TR-44, TR-83, TR-136: a stopped run leaves a corrupt checkpoint untouched.
test('TestRunEpisode_CorruptCheckpoint_Stopped_Kept', async () => {
  const checkpointKey = 'checkpoint:kakuyomu:101:202';
  const corrupt = { version: 2 };
  const harness = createHarness({ [checkpointKey]: corrupt });
  const controller = new AbortController();
  harness.runDeps = { ...harness.runDeps, signal: controller.signal };
  const pending = controlledSend(harness);
  const running = runEpisode(episode, harness.runDeps);
  await waitUntil(() => pending.has('run1:0'));
  controller.abort();
  await running;
  expect(harness.view.storageErrors).toEqual(['corrupt']);
  expect(harness.area.values.get(checkpointKey)).toEqual(corrupt);
});

// FR-STOR-01, FR-CAT-01, TR-44, TR-54, TR-88: a corrupt catalog during a run is reported as a catalog failure with its subject.
test('TestRunEpisode_CorruptCatalog_Reported_CatalogFailure', async () => {
  const harness = createHarness({ 'catalog:kakuyomu:101': { version: 99 } });
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.failures.at(-1)).toMatchObject({
    concept: 'catalog',
    subject: { site: 'kakuyomu', workId: '101' },
    cause: {
      source: 'storage',
      code: 'corrupt',
      recordKey: 'catalog:kakuyomu:101',
    },
  });
  expect(translateRequests(harness)).toEqual([]);
});

// TR-44, TR-54, TR-88: a non-corrupt stored-translation read failure is reported as episode-record and stops the run.
test('TestRunEpisode_StoredReadUnavailable_Reported_EpisodeRecord', async () => {
  const harness = createHarness();
  harness.runDeps.episodes = {
    ...harness.runDeps.episodes,
    readTranslation: () =>
      Promise.reject(
        new StorageError('unavailable', 'translation:kakuyomu:101:202', 'unavailable'),
      ),
  };
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.failures.at(-1)).toMatchObject({
    concept: 'episode-record',
    cause: {
      source: 'storage',
      code: 'unavailable',
      recordKey: 'translation:kakuyomu:101:202',
    },
  });
  expect(translateRequests(harness)).toEqual([]);
});

// TR-44, TR-54, TR-88: a non-corrupt checkpoint read failure is reported as episode-record and stops the run.
test('TestRunEpisode_CheckpointReadUnavailable_Reported_EpisodeRecord', async () => {
  const harness = createHarness();
  harness.runDeps.episodes = {
    ...harness.runDeps.episodes,
    readCheckpoint: () =>
      Promise.reject(new StorageError('unavailable', 'checkpoint:kakuyomu:101:202', 'unavailable')),
  };
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.failures.at(-1)).toMatchObject({
    concept: 'episode-record',
    cause: {
      source: 'storage',
      code: 'unavailable',
      recordKey: 'checkpoint:kakuyomu:101:202',
    },
  });
  expect(translateRequests(harness)).toEqual([]);
});

// FR-TRANS-08, TR-07, TR-83: a cancelled run ignores the late reply and shows no error.
test('TestRunEpisode_Cancel_LateReply_Ignored', async () => {
  const harness = createHarness();
  const controller = new AbortController();
  let complete: (reply: WorkerReply) => void = () => {};
  const pending = new Promise<WorkerReply>((resolve) => {
    complete = resolve;
  });
  let sent: () => void = () => {};
  const sentPromise = new Promise<void>((resolve) => {
    sent = resolve;
  });
  harness.runDeps.signal = controller.signal;
  harness.runDeps.send = (request) => {
    harness.requests.push(request);
    if (request.type === 'cancel') {
      return Promise.resolve({ type: 'cancelled', requestId: request.requestId });
    }
    sent();
    return pending;
  };
  const running = runEpisode(episode, harness.runDeps);
  await sentPromise;
  controller.abort();
  complete({
    type: 'failure',
    requestId: 'run1:0',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'provider' } },
  });
  await running;
  expect(harness.requests).toContainEqual({ type: 'cancel', requestId: 'run1:0' });
  expect(harness.view.errors).toEqual([]);
});

// FR-TRANS-08, TR-43, TR-83: Stop cancels both batches in flight and keeps the empty state.
test('TestRunEpisode_TwoBatchesInFlight_Stopped_CancelsBoth', async () => {
  const harness = createHarness();
  const pending = controlledSend(harness);
  const controller = new AbortController();
  harness.runDeps.signal = controller.signal;
  const running = runEpisode(threeBatchEpisode, harness.runDeps);
  await waitUntil(() => pending.size === 2);

  controller.abort();
  await waitUntil(() => {
    const cancelled = harness.requests.flatMap((request) =>
      request.type === 'cancel' ? [request.requestId] : [],
    );
    return cancelled.includes('run1:0') && cancelled.includes('run1:1');
  });
  await running;
  expect(translateRequests(harness)).toEqual(['run1:0', 'run1:1']);
  expect(harness.view.errors).toEqual([]);
  expect(harness.view.shown).toEqual([]);
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
});

// FR-TRANS-04: progress counts the translated items.
test('TestRunEpisode_TwoBatches_Progress_Counted', async () => {
  const harness = createHarness();
  harness.replies.push(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
    batchReply('run1:1', ['202:body:20']),
  );
  await runEpisode(longEpisode, harness.runDeps);
  expect(harness.view.progressLog).toEqual(['0/22', '21/22', '22/22']);
});

// FR-CACHE-07, TR-28: the load path injects a stored translation and reports the decision.
test('TestInjectStored_StoredHit_Injected_HitDecision', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation(
    storedTranslation(['202:body:0'], episode.sourceFingerprint),
  );
  const decision = await injectStored(episode, {
    episodes: harness.runDeps.episodes,
    view: harness.view,
  });
  expect(decision).toMatchObject({ kind: 'hit', stale: false });
  expect(harness.view.shown).toEqual(['202:title', '202:body:0']);
});

// FR-CACHE-07, FR-VIEW-04, FR-VIEW-05, TR-110, TR-28: a stored blank paragraph's empty translation reaches the view.
test('TestInjectStored_BlankParagraphStored_Injected_Shown', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation({
    ...storedTranslation(['202:body:0'], blankEpisode.sourceFingerprint),
    paragraphs: [
      { id: '202:body:0', text: '訳-202:body:0' },
      { id: '202:body:1', text: '' },
    ],
  });
  await injectStored(blankEpisode, { episodes: harness.runDeps.episodes, view: harness.view });
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
});

// FR-CACHE-07, TR-28: the load path reports a miss and injects nothing.
test('TestInjectStored_NoRecord_Injected_MissDecision', async () => {
  const harness = createHarness();
  await expect(
    injectStored(episode, { episodes: harness.runDeps.episodes, view: harness.view }),
  ).resolves.toEqual({ kind: 'miss' });
  expect(harness.view.shown).toEqual([]);
});

// FR-TRANS-04: a stored hit reports its injected count.
test('TestInjectStored_StoredHit_Reported_Progress', async () => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation(
    storedTranslation(['202:body:0'], episode.sourceFingerprint),
  );
  await injectStored(episode, { episodes: harness.runDeps.episodes, view: harness.view });
  expect(harness.view.progressLog).toEqual(['2/3']);
});

// FR-TRANS-04, TR-28, TR-139: stored progress counts the title and only stored IDs present in the current episode.
test.each([
  [
    'ShrunkStored',
    ['202:body:0', '202:body:1', '202:body:9'],
    '3/3',
    ['202:title', '202:body:0', '202:body:1'],
  ],
  ['GrownStored', ['202:body:0'], '2/3', ['202:title', '202:body:0']],
  ['MissingStoredID', ['202:body:0', '202:body:9'], '2/3', ['202:title', '202:body:0']],
] as const)(
  'TestInjectStored_%s_Reported_CountWithinTotal',
  async (_name, ids, progress, shown) => {
    const harness = createHarness();
    await harness.runDeps.episodes.writeTranslation(
      storedTranslation([...ids], episode.sourceFingerprint),
    );
    await injectStored(episode, { episodes: harness.runDeps.episodes, view: harness.view });
    expect(harness.view.progressLog).toEqual([progress]);
    expect(harness.view.shown).toEqual([...shown]);
  },
);

// FR-TRANS-04, TR-28, TR-139: the run stored-hit path counts the title and only stored IDs present in the current episode.
test.each([
  [
    'ShrunkStored',
    ['202:body:0', '202:body:1', '202:body:9'],
    '3/3',
    ['202:title', '202:body:0', '202:body:1'],
  ],
  ['GrownStored', ['202:body:0'], '2/3', ['202:title', '202:body:0']],
  ['MissingStoredID', ['202:body:0', '202:body:9'], '2/3', ['202:title', '202:body:0']],
] as const)('TestRunEpisode_%s_Reported_CountWithinTotal', async (_name, ids, progress, shown) => {
  const harness = createHarness();
  await harness.runDeps.episodes.writeTranslation(
    storedTranslation([...ids], episode.sourceFingerprint),
  );
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.progressLog).toEqual([progress]);
  expect(harness.view.shown).toEqual([...shown]);
  expect(harness.requests).toEqual([]);
});

// TR-14: the stored catalog is in the prompt.
test('TestRunEpisode_Catalog_Prompt_IncludesRules', async () => {
  const catalog: Catalog = {
    version: 3,
    site: 'kakuyomu',
    workId: '101',
    name: '作品',
    style: '冷靜',
    terms: [['魔導', '魔法']],
    notes: '備註',
    updatedAtMs: 1,
  };
  const harness = createHarness({ 'catalog:kakuyomu:101': catalog });
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  expect(promptOf(harness.requests[0])).toContain('魔導');
  expect(promptOf(harness.requests[0])).toContain('魔法');
  expect(promptOf(harness.requests[0])).toContain('冷靜');
});

// TR-57: the paragraphs before a batch within the 400 budget are sent as context.
test('TestRunEpisode_SecondBatch_Context_BoundedByBudget', async () => {
  const harness = createHarness();
  harness.replies.push(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
    batchReply('run1:1', ['202:body:20']),
  );
  await runEpisode(longEpisode, harness.runDeps);
  const prompt = promptOf(harness.requests[1]);
  expect(prompt).toContain('段落14。');
  expect(prompt).toContain('段落19。');
  expect(prompt).not.toContain('段落13。');
});

/** A catalog of the open work with the given style. */
function catalogWithStyle(style: string | null): Catalog {
  return {
    version: 3,
    site: 'kakuyomu',
    workId: '101',
    name: '作品',
    style,
    terms: [],
    notes: null,
    updatedAtMs: 1,
  };
}

// FR-CAT-09: a catalog with no style uses the default.
test('TestRunEpisode_CatalogWithoutStyle_Sent_UsesDefault', async () => {
  const harness = createHarness({ 'catalog:kakuyomu:101': catalogWithStyle(null) });
  harness.runDeps.defaultStyle = '預設風格';
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  expect(promptOf(harness.requests[0])).toContain('預設風格');
});

// FR-CAT-09: a catalog's own style replaces the default.
test('TestRunEpisode_CatalogWithStyle_Sent_KeepsOwn', async () => {
  const harness = createHarness({ 'catalog:kakuyomu:101': catalogWithStyle('作品風格') });
  harness.runDeps.defaultStyle = '預設風格';
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(episode, harness.runDeps);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toContain('作品風格');
  expect(prompt).not.toContain('預設風格');
});

// FR-TRANS-05, TR-17: the follow-up appends the reply and requests only the missing ID.
test('TestRunEpisode_MissingID_FollowUp_AppendedOnlyMissing', async () => {
  const harness = createHarness();
  harness.replies.push(
    batchReply('run1:0', ['202:body:0']),
    batchReply('run1:0:f1', ['202:body:1']),
  );
  await runEpisode(episode, harness.runDeps);
  const followUp = harness.requests[1];
  if (followUp?.type !== 'translateBatch') {
    throw new Error('expected a batch request');
  }
  expect(followUp.messages).toHaveLength(3);
  expect(followUp.messages[1]?.role).toBe('assistant');
  expect(followUp.messages[2]?.content).toContain('202:body:1');
  expect(followUp.messages[2]?.content).not.toContain('202:body:0');
});

// TR-16: an unknown ID does not count toward completion or reach the view.
test('TestRunEpisode_UnknownIDReplied_NotCounted_NoStoredTranslation', async () => {
  const harness = createHarness();
  harness.replies.push(
    {
      type: 'batch',
      requestId: 'run1:0',
      translations: [
        { id: '202:body:0', text: '訳-202:body:0' },
        { id: '999:0', text: '余分' },
      ],
    },
    batchReply('run1:0:f1', []),
  );
  await runEpisode(episode, harness.runDeps);
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readTranslation(translationKey)).resolves.toBeNull();
  await expect(harness.runDeps.episodes.readCheckpoint(checkpointKey)).resolves.toBeNull();
  expect(harness.view.shown).toEqual([]);
  expect(harness.view.progressLog).toEqual(['0/3']);
  expect(harness.view.errors).toEqual(['provider']);
});

// FR-ERR-02, FR-ERR-03, TR-60, TR-83: an incomplete run stores no translation and keeps its checkpoint.
test('TestRunEpisode_SecondBatchRefused_NotStored_CheckpointKept', async () => {
  const harness = createHarness();
  harness.replies.push(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
    {
      type: 'failure',
      requestId: 'run1:1',
      failure: { concept: 'translation', cause: { source: 'provider', code: 'refused' } },
    },
  );
  await runEpisode(longEpisode, harness.runDeps);
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readTranslation(translationKey)).resolves.toBeNull();
  const checkpointKey = episodeRecordKey({
    kind: 'checkpoint',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const checkpoint = await harness.runDeps.episodes.readCheckpoint(checkpointKey);
  expect(checkpoint?.paragraphs).toHaveLength(20);
});

// TR-13, TR-108, TR-43: the title is the first item of the first batch and stays out of later batches and context.
test('TestRunEpisode_TitlePrompt_Requested_FirstInFirstBatchOnly', async () => {
  const harness = createHarness();
  harness.replies.push(
    batchReply(
      'run1:0',
      longEpisode.body.slice(0, 20).map((paragraph) => paragraph.id),
    ),
    batchReply('run1:1', ['202:body:20']),
  );
  await runEpisode(longEpisode, harness.runDeps);
  const firstPrompt = promptOf(harness.requests[0]);
  const secondPrompt = promptOf(harness.requests[1]);
  const firstHeading = firstPrompt.slice(firstPrompt.lastIndexOf('## Items to translate'));
  expect(firstHeading).toContain('[202:title] 第一話');
  expect(firstHeading.indexOf('[202:title]')).toBeLessThan(firstHeading.indexOf('[202:body:0]'));
  expect(secondPrompt).not.toContain('[202:title]');
  expect(secondPrompt).not.toContain('第一話');
});

// TR-107, TR-108, TR-43: a title longer than the batch budget is its own batch and body paragraphs follow.
test('TestRunEpisode_LongTitle_Started_TitleOwnBatch', async () => {
  const longTitle: Episode = {
    ...episode,
    episodeTitle: { id: '202:title', section: 'title', text: '題'.repeat(2000) },
  };
  const harness = createHarness();
  harness.replies.push(
    batchReply('run1:0', []),
    batchReply('run1:1', ['202:body:0', '202:body:1']),
  );
  await runEpisode(longTitle, harness.runDeps);
  expect(harness.requests).toHaveLength(2);
  const titlePrompt = promptOf(harness.requests[0]);
  expect(titlePrompt).toContain(`[202:title] ${'題'.repeat(2000)}`);
  expect(titlePrompt).not.toContain('[202:body:0]');
  const bodyPrompt = promptOf(harness.requests[1]);
  expect(bodyPrompt).not.toContain('[202:title]');
  expect(bodyPrompt).toContain('[202:body:0]');
  expect(bodyPrompt).toContain('[202:body:1]');
});

// TR-108, TR-139: an episode with no body paragraphs requests a title-only batch and counts N = 1.
test('TestRunEpisode_TitleOnlyEpisode_Started_TitleOnlyBatchStored', async () => {
  const titleOnly: Episode = { ...episode, body: [] };
  const harness = createHarness();
  harness.replies.push(batchReply('run1:0', []));
  await runEpisode(titleOnly, harness.runDeps);
  expect(harness.requests).toHaveLength(1);
  expect(promptOf(harness.requests[0])).toContain('[202:title] 第一話');
  expect(harness.view.shown).toEqual(['202:title']);
  expect(harness.view.progressLog).toEqual(['0/1', '1/1']);
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readTranslation(translationKey)).resolves.toMatchObject({
    version: 5,
    episodeTitle: '訳-202:title',
    paragraphs: [],
  });
});

// FR-TRANS-10, TR-110, TR-138: a blank title is included as a blank item and accepted with empty text.
test('TestRunEpisode_BlankTitle_Replied_AcceptedEmptyStored', async () => {
  const blankTitle: Episode = {
    ...episode,
    episodeTitle: { id: '202:title', section: 'title', text: '' },
  };
  const harness = createHarness();
  harness.replies.push({
    requestId: 'run1:0',
    type: 'batch',
    translations: [
      { id: '202:title', text: '無視される' },
      { id: '202:body:0', text: '訳-202:body:0' },
      { id: '202:body:1', text: '訳-202:body:1' },
    ],
  });
  await runEpisode(blankTitle, harness.runDeps);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toMatch(/^\[202:title\]$/m);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.view.progressLog).toEqual(['0/3', '3/3']);
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  await expect(harness.runDeps.episodes.readTranslation(translationKey)).resolves.toMatchObject({
    episodeTitle: '',
    paragraphs: [
      { id: '202:body:0', text: '訳-202:body:0' },
      { id: '202:body:1', text: '訳-202:body:1' },
    ],
  });
});

// FR-TRANS-05, TR-17, TR-138: a missing title gets one append-only follow-up naming only the title ID.
test('TestRunEpisode_MissingTitle_FollowedUp_OnlyTitle', async () => {
  const harness = createHarness();
  harness.replies.push(
    {
      type: 'batch',
      requestId: 'run1:0',
      translations: [
        { id: '202:body:0', text: '訳-202:body:0' },
        { id: '202:body:1', text: '訳-202:body:1' },
      ],
    },
    {
      type: 'batch',
      requestId: 'run1:0:f1',
      translations: [{ id: '202:title', text: '訳-202:title' }],
    },
  );
  await runEpisode(episode, harness.runDeps);
  expect(harness.requests).toHaveLength(2);
  const followUp = harness.requests[1];
  if (followUp?.type !== 'translateBatch') {
    throw new Error('expected a batch request');
  }
  expect(followUp.requestId).toBe('run1:0:f1');
  expect(followUp.messages).toHaveLength(3);
  expect(followUp.messages[2]?.content).toContain('202:title');
  expect(followUp.messages[2]?.content).not.toContain('202:body:0');
  expect(followUp.messages[2]?.content).not.toContain('202:body:1');
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.view.progressLog).toEqual(['0/3', '3/3']);
});

// TR-122, TR-72: a migrated version 3 checkpoint keeps its legacy fingerprint and is not resumed.
test('TestRunEpisode_LegacyV3Checkpoint_NotResumed_RetranslatesTitle', async () => {
  const raw = {
    site: 'kakuyomu' as const,
    workId: '101',
    episodeId: '202',
    workTitle: [{ kind: 'text' as const, text: '第一話' }],
    episodeTitle: {
      id: '202:title',
      section: 'title' as const,
      parts: [{ kind: 'text' as const, text: '第一話' }],
    },
    preface: [],
    body: [
      {
        id: '202:body:0',
        section: 'body' as const,
        parts: [{ kind: 'text' as const, text: '太郎は扉を開けた。' }],
      },
      {
        id: '202:body:1',
        section: 'body' as const,
        parts: [{ kind: 'ruby' as const, base: '強敵', reading: 'とも' }],
      },
    ],
    afterword: [],
  };
  const shaped = shapeEpisode({
    ...raw,
    workTitle: [{ kind: 'text', text: '作品名' }],
  });
  const harness = createHarness({
    'checkpoint:kakuyomu:101:202': {
      version: 3,
      site: 'kakuyomu',
      workId: '101',
      episodeId: '202',
      translatedBy: model,
      paragraphs: [{ id: '202:0', text: '旧訳' }],
      sourceFingerprint: '5b11f61b9f64ff1c',
      updatedAtMs: 1,
    },
  });
  harness.replies.push(batchReply('run1:0', ['202:body:0', '202:body:1']));
  await runEpisode(shaped, harness.runDeps);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt).toContain('[202:title]');
  expect(prompt).toContain('[202:body:0]');
  expect(prompt).toContain('[202:body:1]');
});

// FR-CACHE-08, TR-122, TR-28, TR-139: a migrated version 3 record shows its body only, no title block, and reports (N-1)/N stale.
test('TestRunEpisode_MigratedV3Record_ShowsBodyOnly_StaleAndTitleMissing', async () => {
  const harness = createHarness({
    'translation:kakuyomu:101:202': {
      version: 3,
      site: 'kakuyomu',
      workId: '101',
      episodeId: '202',
      translatedBy: model,
      paragraphs: [
        { id: '202:0', text: '旧訳0' },
        { id: '202:1', text: '旧訳1' },
      ],
      sourceFingerprint: '5b11f61b9f64ff1c',
      updatedAtMs: 1,
    },
  });
  await runEpisode(episode, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:body:0', '202:body:1']);
  expect(harness.view.staleCount).toBe(1);
  expect(harness.view.progressLog).toEqual(['2/3']);
  expect(harness.requests).toEqual([]);
});

// FR-CACHE-08, TR-122, TR-28, TR-139: a migrated version 3 record under a blank current title counts the title unit done and stays stale.
test('TestRunEpisode_MigratedV3Record_BlankTitle_CountsTitleDoneStale', async () => {
  const blankTitle: Episode = {
    ...episode,
    episodeTitle: { id: '202:title', section: 'title', text: '' },
  };
  const harness = createHarness({
    'translation:kakuyomu:101:202': {
      version: 3,
      site: 'kakuyomu',
      workId: '101',
      episodeId: '202',
      translatedBy: model,
      paragraphs: [
        { id: '202:0', text: '旧訳0' },
        { id: '202:1', text: '旧訳1' },
      ],
      sourceFingerprint: '5b11f61b9f64ff1c',
      updatedAtMs: 1,
    },
  });
  await runEpisode(blankTitle, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.view.staleCount).toBe(1);
  expect(harness.view.progressLog).toEqual(['3/3']);
  expect(harness.requests).toEqual([]);
});

// FR-CACHE-08, TR-28, TR-48, TR-139: a stale non-empty stored title under a blank current title is accepted empty, counts the title unit done and stays stale.
test('TestRunEpisode_StaleStoredTitleBlankSource_Shown_EmptyTitleDoneStale', async () => {
  const blankTitle: Episode = {
    ...episode,
    episodeTitle: { id: '202:title', section: 'title', text: '' },
  };
  const harness = createHarness({
    'translation:kakuyomu:101:202': {
      version: 4,
      site: 'kakuyomu',
      workId: '101',
      episodeId: '202',
      translatedBy: model,
      episodeTitle: '旧題',
      paragraphs: [
        { id: '202:0', text: '旧訳0' },
        { id: '202:1', text: '旧訳1' },
      ],
      sourceFingerprint: '5b11f61b9f64ff1c',
      updatedAtMs: 1,
    },
  });
  await runEpisode(blankTitle, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0', '202:body:1']);
  expect(harness.view.shownTexts[0]).toBe('');
  expect(harness.view.staleCount).toBe(1);
  expect(harness.view.progressLog).toEqual(['3/3']);
  expect(harness.requests).toEqual([]);
});

// FR-TRANS-02, FR-TRANS-12, FR-TRANS-04, TR-09, TR-13, TR-43, TR-139: all sections translate in stream order with progress N.
test('TestRunEpisode_SectionEpisode_Started_TranslatesSectionsInOrder', async () => {
  const harness = createHarness();
  harness.replies.push(batchReply('run1:0', ['202:preface:0', '202:body:0', '202:afterword:0']));
  await runEpisode(sectionEpisode, harness.runDeps);
  expect(harness.requests).toHaveLength(1);
  const prompt = promptOf(harness.requests[0]);
  expect(prompt.indexOf('[202:title] 第一話')).toBeLessThan(
    prompt.indexOf('[202:preface:0] 前書き。'),
  );
  expect(prompt.indexOf('[202:preface:0] 前書き。')).toBeLessThan(
    prompt.indexOf('[202:body:0] 本文。'),
  );
  expect(prompt.indexOf('[202:body:0] 本文。')).toBeLessThan(
    prompt.indexOf('[202:afterword:0] 後書き。'),
  );
  expect(harness.view.shown).toEqual([
    '202:title',
    '202:preface:0',
    '202:body:0',
    '202:afterword:0',
  ]);
  expect(harness.view.progressLog).toEqual(['0/4', '4/4']);
  const translationKey = episodeRecordKey({
    kind: 'translation',
    site: 'kakuyomu',
    workId: '101',
    episodeId: '202',
  });
  const stored = await harness.runDeps.episodes.readTranslation(translationKey);
  expect(stored?.version).toBe(5);
  expect(stored?.episodeTitle).toBe('訳-202:title');
  expect(stored?.paragraphs.map((paragraph) => paragraph.id)).toEqual([
    '202:preface:0',
    '202:body:0',
    '202:afterword:0',
  ]);
});

// TR-13, TR-26, TR-43, TR-71: checkpoint prefixes advance in title-preface-body-afterword order.
test('TestRunEpisode_SectionEpisode_Checkpoint_AdvancesInSectionOrder', async () => {
  const longSections: Episode = {
    ...episode,
    preface: [{ id: '202:preface:0', section: 'preface', text: '前'.repeat(1201) }],
    body: [{ id: '202:body:0', section: 'body', text: '本'.repeat(1201) }],
    afterword: [{ id: '202:afterword:0', section: 'afterword', text: '後'.repeat(1201) }],
  };
  const harness = createHarness();
  const store = createEpisodeStore(harness.area);
  const checkpoints: StoredTranslation[] = [];
  harness.runDeps.episodes = {
    ...store,
    async writeCheckpoint(record) {
      checkpoints.push(record);
      await store.writeCheckpoint(record);
    },
  };
  const pending = controlledSend(harness);
  const running = runEpisode(longSections, harness.runDeps);
  await waitUntil(() => pending.size === 2);
  pending.get('run1:0')?.resolve(batchReply('run1:0', ['202:preface:0']));
  await waitUntil(() => pending.has('run1:2'));
  pending.get('run1:1')?.resolve(batchReply('run1:1', ['202:body:0']));
  await waitUntil(() => checkpoints.length >= 2);
  pending.get('run1:2')?.resolve(batchReply('run1:2', ['202:afterword:0']));
  await running;
  expect(
    checkpoints.map((checkpoint) => checkpoint.paragraphs.map((paragraph) => paragraph.id)),
  ).toEqual([['202:preface:0'], ['202:preface:0', '202:body:0']]);
  expect(checkpoints.map((checkpoint) => checkpoint.episodeTitle)).toEqual([
    '訳-202:title',
    '訳-202:title',
  ]);
  expect(harness.view.progressLog).toEqual(['0/4', '2/4', '3/4', '4/4']);
});

// FR-CACHE-08, TR-122, TR-28, TR-139: a migrated version 4 record shows its title and body only, stale, at 2/4.
test('TestRunEpisode_OldV4SectionRecord_Opened_ShowsBodyOnlyAndStale', async () => {
  const harness = createHarness({
    'translation:kakuyomu:101:202': {
      version: 4,
      site: 'kakuyomu',
      workId: '101',
      episodeId: '202',
      translatedBy: model,
      episodeTitle: '旧題',
      paragraphs: [{ id: '202:0', text: '旧訳' }],
      sourceFingerprint: 'ffffffffffffffff',
      updatedAtMs: 1,
    },
  });
  await runEpisode(sectionEpisode, harness.runDeps);
  expect(harness.view.shown).toEqual(['202:title', '202:body:0']);
  expect(harness.view.staleCount).toBe(1);
  expect(harness.view.progressLog).toEqual(['2/4']);
  expect(harness.requests).toEqual([]);
});

// FR-ERR-02, FR-ERR-03, TR-60, TR-83: a refused section batch marks the title and every section item ID.
test('TestRunEpisode_SectionEpisode_Refused_MarksSectionIDs', async () => {
  const harness = createHarness();
  harness.replies.push({
    type: 'failure',
    requestId: 'run1:0',
    failure: { concept: 'translation', cause: { source: 'provider', code: 'refused' } },
  });
  await runEpisode(sectionEpisode, harness.runDeps);
  expect(harness.view.refusedIds).toEqual([
    '202:title',
    '202:preface:0',
    '202:body:0',
    '202:afterword:0',
  ]);
  expect(harness.view.shown).toEqual([]);
  expect(harness.requests).toHaveLength(1);
});
