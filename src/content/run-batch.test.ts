import { expect, test, vi } from 'vitest';
import type { ModelChoice, ProviderMessage } from '@/domain/provider';
import type { TranslationItem } from '@/domain/translation';
import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
import { type BatchDeps, reportFailure, translateBatchWithFollowUp } from './run-batch';

const model: ModelChoice = { provider: 'opencode-go', model: 'm1' };

const messages: ProviderMessage[] = [{ role: 'user', content: 'translate' }];

const item = (id: string, source = '原文'): TranslationItem => ({
  id,
  section: 'body',
  text: source,
});

const batchReply = (requestId: string, translations: Array<[string, string]>): WorkerReply => ({
  type: 'batch',
  requestId,
  translations: translations.map(([id, text]) => ({ id, text })),
});

/** One run over a queue of replies, recording the requests it sends. */
function harness(replies: WorkerReply[]): { deps: BatchDeps; requests: WorkerRequest[] } {
  const queue = [...replies];
  const requests: WorkerRequest[] = [];
  return {
    requests,
    deps: {
      send(request) {
        requests.push(request);
        const reply = queue.shift();
        return reply === undefined ? Promise.reject(new Error('no reply')) : Promise.resolve(reply);
      },
    },
  };
}

// TR-16: an unknown ID never leaves the batch layer.
test('TestTranslateBatchWithFollowUp_UnknownID_Replied_Dropped', async () => {
  const { deps } = harness([
    batchReply('r:0', [
      ['1:body:0', '訳'],
      ['9:9', '余分'],
    ]),
  ]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0')], messages),
  ).resolves.toEqual({ kind: 'complete', translations: [{ id: '1:body:0', text: '訳' }] });
});

// FR-TRANS-05, TR-17: a follow-up fills an ID whose first reply was empty.
test('TestTranslateBatchWithFollowUp_EmptyFirstRound_FollowedUp_Accepted', async () => {
  const { deps, requests } = harness([
    batchReply('r:0', [['1:body:0', '']]),
    batchReply('r:0:f1', [['1:body:0', '訳']]),
  ]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0')], messages),
  ).resolves.toEqual({ kind: 'complete', translations: [{ id: '1:body:0', text: '訳' }] });
  expect(requests[1]).toMatchObject({ type: 'translateBatch', requestId: 'r:0:f1' });
});

// TR-16: the result keeps batch order when a later round fills an earlier ID.
test('TestTranslateBatchWithFollowUp_EarlierIDFilledLater_Replied_OrderedByBatch', async () => {
  const { deps } = harness([
    batchReply('r:0', [['1:body:1', '二']]),
    batchReply('r:0:f1', [['1:body:0', '一']]),
  ]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0'), item('1:body:1')], messages),
  ).resolves.toEqual({
    kind: 'complete',
    translations: [
      { id: '1:body:0', text: '一' },
      { id: '1:body:1', text: '二' },
    ],
  });
});

// TR-16: a later round never replaces an accepted entry.
test('TestTranslateBatchWithFollowUp_RepeatWithEmptyText_Replied_KeepsAccepted', async () => {
  const { deps } = harness([
    batchReply('r:0', [['1:body:0', '第一']]),
    batchReply('r:0:f1', [
      ['1:body:0', ''],
      ['1:body:1', '第二'],
    ]),
  ]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0'), item('1:body:1')], messages),
  ).resolves.toEqual({
    kind: 'complete',
    translations: [
      { id: '1:body:0', text: '第一' },
      { id: '1:body:1', text: '第二' },
    ],
  });
});

// FR-TRANS-05, TR-110, TR-17: a whitespace-only translation of a non-blank source is a miss.
test('TestTranslateBatchWithFollowUp_WhitespaceForText_Replied_FollowedUp', async () => {
  const { deps, requests } = harness([
    batchReply('r:0', [['1:body:0', '   ']]),
    batchReply('r:0:f1', [['1:body:0', '訳']]),
  ]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0')], messages),
  ).resolves.toEqual({ kind: 'complete', translations: [{ id: '1:body:0', text: '訳' }] });
  expect(requests).toHaveLength(2);
});

// TR-110: a blank shaped source accepts a blank translation.
test('TestTranslateBatchWithFollowUp_BlankSourceEmptyText_Replied_Accepted', async () => {
  const { deps, requests } = harness([batchReply('r:0', [['1:body:0', '']])]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0', '')], messages),
  ).resolves.toEqual({ kind: 'complete', translations: [{ id: '1:body:0', text: '' }] });
  expect(requests).toHaveLength(1);
});

// TR-110: a blank source's invented translation is accepted as empty text.
test('TestTranslateBatchWithFollowUp_BlankSourceInventedText_Replied_AcceptedEmpty', async () => {
  const { deps, requests } = harness([batchReply('r:0', [['1:body:0', '捏造']])]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0', '')], messages),
  ).resolves.toEqual({ kind: 'complete', translations: [{ id: '1:body:0', text: '' }] });
  expect(requests).toHaveLength(1);
});

// FR-TRANS-05, TR-17: a batch that still misses an ID after its follow-up is incomplete.
test('TestTranslateBatchWithFollowUp_StillMissing_FollowedUp_Incomplete', async () => {
  const { deps } = harness([batchReply('r:0', []), batchReply('r:0:f1', [])]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0')], messages),
  ).resolves.toEqual({ kind: 'incomplete' });
});

// FR-TRANS-05, TR-110, TR-17: a rendered ruby source is not blank, so an empty translation is a miss.
test('TestTranslateBatchWithFollowUp_RenderedRubySource_EmptyReplied_FollowedUp', async () => {
  const ruby: TranslationItem = { id: '1:body:0', section: 'body', text: '強敵（とも）' };
  const { deps, requests } = harness([
    batchReply('r:0', [['1:body:0', '']]),
    batchReply('r:0:f1', [['1:body:0', '勁敵（好友）']]),
  ]);
  await expect(translateBatchWithFollowUp(deps, 'r:0', model, [ruby], messages)).resolves.toEqual({
    kind: 'complete',
    translations: [{ id: '1:body:0', text: '勁敵（好友）' }],
  });
  expect(requests).toHaveLength(2);
});

// FR-TRANS-05, TR-07, TR-17: cancelling a follow-up sends the cancel with its round-numbered ID.
test('TestTranslateBatchWithFollowUp_CancelDuringFollowUp_Cancelled_UsesFollowUpID', async () => {
  const controller = new AbortController();
  const requests: WorkerRequest[] = [];
  let batchCalls = 0;
  const deps: BatchDeps = {
    signal: controller.signal,
    send(request) {
      requests.push(request);
      if (request.type === 'cancel') {
        return Promise.resolve({ type: 'cancelled', requestId: request.requestId });
      }
      if (request.type !== 'translateBatch') {
        return Promise.reject(new Error(`unexpected request ${request.type}`));
      }
      batchCalls += 1;
      if (batchCalls === 1) {
        return Promise.resolve(batchReply('r:0', []));
      }
      controller.abort();
      return Promise.resolve(batchReply('r:0:f1', [['1:body:0', '訳']]));
    },
  };
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0')], messages),
  ).resolves.toEqual({ kind: 'cancelled' });
  expect(requests).toContainEqual({ type: 'cancel', requestId: 'r:0:f1' });
});

// FR-TRANS-08, TR-07, TR-83: a cancelled reply yields the cancelled outcome with no failure view.
test('TestTranslateBatchWithFollowUp_CancelledReply_Received_CancelledNoFailureView', async () => {
  const { deps } = harness([{ type: 'cancelled', requestId: 'r:0' }]);
  const outcome = await translateBatchWithFollowUp(
    deps,
    'r:0',
    model,
    [item('1:body:0')],
    messages,
  );
  expect(outcome).toEqual({ kind: 'cancelled' });
  const showRefused = vi.fn();
  const showFailure = vi.fn();
  if (outcome.kind === 'cancelled') {
    reportFailure(outcome, [item('1:body:0')], { showRefused, showFailure });
  }
  expect(showRefused).not.toHaveBeenCalled();
  expect(showFailure).not.toHaveBeenCalled();
});

// FR-ERR-02, FR-ERR-03, TR-60: a refused outcome marks every item and returns nothing.
test('TestReportFailure_RefusedBatch_Marked_ReturnsNothing', () => {
  const refused: string[] = [];
  const result = reportFailure({ kind: 'refused' }, [item('1:body:0'), item('1:body:1')], {
    showRefused: (id) => refused.push(id),
    showFailure: () => undefined,
  });
  expect(result).toBeUndefined();
  expect(refused).toEqual(['1:body:0', '1:body:1']);
});

// TR-53, TR-54: a refused failure reply is the refusal state, not a displayed failure.
test('TestTranslateBatchWithFollowUp_RefusedFailureReply_Replied_Refused', async () => {
  const { deps } = harness([
    {
      type: 'failure',
      requestId: 'r:0',
      failure: { concept: 'translation', cause: { source: 'provider', code: 'refused' } },
    },
  ]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0')], messages),
  ).resolves.toEqual({ kind: 'refused' });
});

// TR-53, TR-54: a non-refusal failure reply keeps its concept failure.
test('TestTranslateBatchWithFollowUp_StorageFailureReply_Replied_FailureKept', async () => {
  const failure = {
    concept: 'translation' as const,
    cause: {
      source: 'storage' as const,
      code: 'quota' as const,
      recordKey: 'key:opencode',
      detail: null,
    },
  };
  const { deps } = harness([{ type: 'failure', requestId: 'r:0', failure }]);
  await expect(
    translateBatchWithFollowUp(deps, 'r:0', model, [item('1:body:0')], messages),
  ).resolves.toEqual({ kind: 'failure', failure });
});
