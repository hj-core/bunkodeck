import { afterEach, expect, test, vi } from 'vitest';
import {
  parseSessionRequest,
  parseWorkerRequest,
  SessionRequestSchema,
  WorkerRequestSchema,
} from './protocol';
import { respondTo } from './respond';

afterEach(() => {
  vi.restoreAllMocks();
});

// TR-03, TR-06: a handled message is claimed synchronously and answered through sendResponse.
test('TestRespondTo_HandledMessage_Returns_TrueAndSendsReply', async () => {
  const listener = respondTo({
    parse: () => ({ type: 'ack' }),
    handle: () => Promise.resolve({ type: 'ack' }),
  });
  const send = vi.fn();
  expect(listener({ type: 'ack' }, {}, send)).toBe(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'ack' }));
});

// TR-06: an unmatched message is not claimed and is never answered.
test('TestRespondTo_UnmatchedMessage_Returns_UndefinedWithoutReply', () => {
  const parse = vi.fn(() => undefined);
  const handle = vi.fn(() => Promise.resolve(null));
  const listener = respondTo({ parse, handle });
  const send = vi.fn();
  expect(listener({ type: 'other' }, {}, send)).toBeUndefined();
  expect(parse).toHaveBeenCalledTimes(1);
  expect(handle).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

// TR-06: a rejected handler settles the channel with no value and no unhandled rejection.
test('TestRespondTo_RejectedHandler_Settles_WithoutReplyValue', async () => {
  const listener = respondTo({
    parse: () => ({ type: 'ack' }),
    handle: () => Promise.reject(new Error('failed')),
  });
  const send = vi.fn();
  expect(listener({ type: 'ack' }, {}, send)).toBe(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(undefined));
});

// TR-06: a synchronous handler throw is claimed and settles with no value.
test('TestRespondTo_ThrowingHandler_Settles_WithoutReplyValue', () => {
  const listener = respondTo({
    parse: () => ({ type: 'ack' }),
    handle: () => {
      throw new Error('sync failed');
    },
  });
  const send = vi.fn();
  expect(listener({ type: 'ack' }, {}, send)).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(undefined);
});

// TR-03, TR-06: one message is parsed once and the typed request reaches the handler.
test('TestRespondTo_ParsedMessage_ParseCalled_PassesTypedRequestOnce', async () => {
  const request = { type: 'ack' as const, requestId: 'r1' };
  const parse = vi.fn((message: unknown) => (message === request ? request : undefined));
  const handle = vi.fn((_request: typeof request) => Promise.resolve(null));
  const listener = respondTo({ parse, handle });
  const sender = { tab: { id: 3 } };
  const send = vi.fn();
  expect(listener(request, sender, send)).toBe(true);
  expect(parse).toHaveBeenCalledTimes(1);
  expect(parse).toHaveBeenCalledWith(request);
  expect(handle).toHaveBeenCalledTimes(1);
  expect(handle).toHaveBeenCalledWith(request, sender);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(null));
});

// TR-06: malformed and foreign messages stay unclaimed with no reply at the parse boundary.
const invalidBoundaryCases: Array<[string, (message: unknown) => unknown, unknown]> = [
  ['WorkerUnknown', parseWorkerRequest, { type: 'unknown' }],
  ['WorkerMalformed', parseWorkerRequest, { type: 'readCatalog' }],
  ['SessionForeign', parseSessionRequest, { type: 'readSettings' }],
  ['SessionMalformed', parseSessionRequest, { type: 'setView', view: 'sideways' }],
];

test.each(invalidBoundaryCases)(
  'TestRespondTo_%s_Parsed_NotClaimed',
  (_case, boundaryParse, message) => {
    const parse = vi.fn(boundaryParse);
    const handle = vi.fn(() => Promise.resolve(null));
    const listener = respondTo({ parse, handle });
    const send = vi.fn();
    expect(listener(message, {}, send)).toBeUndefined();
    expect(parse).toHaveBeenCalledTimes(1);
    expect(handle).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  },
);

// TR-03, TR-06: the worker boundary parses one valid request with the schema once.
test('TestParseWorkerRequest_ValidWorkerMessage_Parsed_SingleSchemaParse', () => {
  const safeParse = vi.spyOn(WorkerRequestSchema, 'safeParse');
  const message = { type: 'cancel', requestId: 'r1' };
  expect(parseWorkerRequest(message)).toEqual(message);
  expect(safeParse).toHaveBeenCalledTimes(1);
});

// TR-03, TR-06: the session boundary parses one valid request with the schema once.
test('TestParseSessionRequest_ValidSessionMessage_Parsed_SingleSchemaParse', () => {
  const safeParse = vi.spyOn(SessionRequestSchema, 'safeParse');
  const message = { type: 'setView', view: 'bilingual' };
  expect(parseSessionRequest(message)).toEqual(message);
  expect(safeParse).toHaveBeenCalledTimes(1);
});
