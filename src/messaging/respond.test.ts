import { expect, test, vi } from 'vitest';
import { respondTo } from './respond';

// TR-06: a handled message is claimed synchronously and answered through sendResponse.
test('TestRespondTo_HandledMessage_Returns_TrueAndSendsReply', async () => {
  const listener = respondTo({
    match: () => true,
    handle: () => Promise.resolve({ type: 'ack' }),
  });
  const send = vi.fn();
  expect(listener({ type: 'ack' }, {}, send)).toBe(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'ack' }));
});

// TR-06: an unmatched message is not claimed and is never answered.
test('TestRespondTo_UnmatchedMessage_Returns_UndefinedWithoutReply', () => {
  const listener = respondTo({ match: () => false, handle: () => Promise.resolve(null) });
  const send = vi.fn();
  expect(listener({ type: 'other' }, {}, send)).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

// TR-06: a rejected handler settles the channel with no value and no unhandled rejection.
test('TestRespondTo_RejectedHandler_Settles_WithoutReplyValue', async () => {
  const listener = respondTo({
    match: () => true,
    handle: () => Promise.reject(new Error('failed')),
  });
  const send = vi.fn();
  expect(listener({ type: 'ack' }, {}, send)).toBe(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(undefined));
});

// TR-06: a synchronous handler throw is claimed and settles with no value.
test('TestRespondTo_ThrowingHandler_Settles_WithoutReplyValue', () => {
  const listener = respondTo({
    match: () => true,
    handle: () => {
      throw new Error('sync failed');
    },
  });
  const send = vi.fn();
  expect(listener({ type: 'ack' }, {}, send)).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(undefined);
});
