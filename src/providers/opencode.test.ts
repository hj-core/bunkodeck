import { expect, test } from 'vitest';
import { ProviderError, type ProviderErrorCode } from '@/domain/failure';
import type { Provider, ProviderMessage, ProviderRequest } from '@/domain/provider';
import type { ApiFamily, OpenCodeProviderOptions } from './opencode';
import {
  createOpenCodeProvider,
  OPENCODE_GO_ENTRY,
  OPENCODE_GO_PROFILE,
  OPENCODE_ZEN_PROFILE,
} from './opencode';
import type { Fetch, ProviderHandle, ProviderProfile } from './types';
import { MODEL_LIST_CACHE_TTL_MS } from './types';

const prompt = 'この段落を翻訳してください。';
const request: ProviderRequest = {
  model: 'model-1',
  messages: [{ role: 'user', content: prompt }],
};
const apiKey = 'sk-placeholder-key';

/** Builds a JSON response. */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Builds a chat-completion envelope. */
function chatReply(content: string | null, finishReason: string | null = 'stop'): Response {
  return jsonResponse({ choices: [{ message: { content }, finish_reason: finishReason }] });
}

/** A fetch that returns one response and records each call. */
function recordingFetch(response: Response): {
  fetch: Fetch;
  calls: Array<{ url: string; init: RequestInit | undefined }>;
} {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  return {
    calls,
    fetch: (input, init) => {
      calls.push({ url: String(input), init });
      return Promise.resolve(response);
    },
  };
}

/** Creates a Go provider with the given fetch and options. */
function goProvider(fetch: Fetch, options: Partial<OpenCodeProviderOptions> = {}): Provider {
  return createOpenCodeProvider({ profile: OPENCODE_GO_PROFILE, apiKey, fetch, ...options });
}

/** Creates a Zen provider with the given fetch and options. */
function zenProvider(fetch: Fetch, options: Partial<OpenCodeProviderOptions> = {}): Provider {
  return createOpenCodeProvider({ profile: OPENCODE_ZEN_PROFILE, apiKey, fetch, ...options });
}

/** The Anthropic Messages envelope. */
function messagesReply(text: string): Response {
  return jsonResponse({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'model-1',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  });
}

/** The OpenAI Responses envelope. */
function responsesReply(text: string): Response {
  return jsonResponse({
    id: 'resp_1',
    object: 'response',
    created_at: 0,
    status: 'completed',
    model: 'model-1',
    output: [
      {
        type: 'message',
        id: 'msg_1',
        status: 'completed',
        role: 'assistant',
        content: [{ type: 'output_text', text, annotations: [] }],
      },
    ],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
}

/** The Google generateContent envelope. */
function googleReply(text: string): Response {
  return jsonResponse({
    candidates: [{ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
  });
}

/** Resolves one fixed API family. */
function resolves(value: ApiFamily): () => Promise<ApiFamily> {
  return () => Promise.resolve(value);
}

// TR-111: the OpenCode Go profile has its own provider ID and base URL.
test('TestOpenCodeGoProfile_Entry_Read_HasIDAndBaseURL', () => {
  expect(OPENCODE_GO_PROFILE).toEqual({
    id: 'opencode-go',
    baseUrl: 'https://opencode.ai/inference/go',
  });
});

// TR-111: the OpenCode Zen profile has its own provider ID and base URL.
test('TestOpenCodeZenProfile_Entry_Read_HasIDAndBaseURL', () => {
  expect(OPENCODE_ZEN_PROFILE).toEqual({
    id: 'opencode-zen',
    baseUrl: 'https://opencode.ai/inference',
  });
});

// TR-04, TR-19, TR-111: the request goes through the AI SDK to the profile's base URL with the key and the prompt.
test('TestCreateOpenCodeProvider_Request_Built_UsesProfileURLAuthAndPrompt', async () => {
  const { fetch, calls } = recordingFetch(chatReply('{"translations":[]}'));
  await goProvider(fetch).translate(request);
  expect(calls).toHaveLength(1);
  const call = calls[0];
  if (call === undefined) {
    throw new Error('no request was sent');
  }
  expect(call.url).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions');
  expect(call.init?.method).toBe('POST');
  const headers = new Headers(call.init?.headers);
  expect(headers.get('authorization')).toBe(`Bearer ${apiKey}`);
  expect(headers.get('content-type')).toBe('application/json');
  const body = JSON.parse(call.init?.body as string);
  expect(body).toMatchObject({ model: 'model-1', messages: request.messages });
  expect(body).not.toHaveProperty('response_format');
});

// TR-17: the adapter sends every message of the conversation in order.
test('TestCreateOpenCodeProvider_Conversation_Sent_KeepsMessageOrder', async () => {
  const { fetch, calls } = recordingFetch(chatReply('{"translations":[]}'));
  const messages: ProviderMessage[] = [
    { role: 'user', content: '最初。' },
    { role: 'assistant', content: '{"translations":[]}' },
    { role: 'user', content: '続き。' },
  ];
  await goProvider(fetch).translate({ model: 'model-1', messages });
  const call = calls[0];
  if (call === undefined) {
    throw new Error('no request was sent');
  }
  expect(JSON.parse(call.init?.body as string).messages).toEqual(messages);
});

// TR-83: the request carries its abort signal to fetch.
test('TestCreateOpenCodeProvider_Signal_Sent_ReachesFetch', async () => {
  const { fetch, calls } = recordingFetch(chatReply('{"translations":[]}'));
  const signal = new AbortController().signal;
  await goProvider(fetch).translate({ ...request, signal });
  expect(calls[0]?.init?.signal).toBe(signal);
});

// TR-111: the adapter uses the profile it is given, not a fixed URL.
test('TestCreateOpenCodeProvider_AnotherProfile_Built_UsesThatBaseURL', async () => {
  const { fetch, calls } = recordingFetch(chatReply('{"translations":[]}'));
  await zenProvider(fetch).translate(request);
  expect(calls[0]?.url).toBe('https://opencode.ai/inference/openai/v1/chat/completions');
});

// TR-19: the model's JSON content becomes the provider reply.
test('TestCreateOpenCodeProvider_ValidReply_Resolved_ReturnsTranslations', async () => {
  const fetch: Fetch = () =>
    Promise.resolve(chatReply('{"translations":[{"id":"1:0","text":"訳文"}]}'));
  await expect(goProvider(fetch).translate(request)).resolves.toEqual({
    translations: [{ id: '1:0', text: '訳文' }],
  });
});

const statusCases: Array<[string, number, ProviderErrorCode]> = [
  ['Unauthorized', 401, 'invalid-key'],
  ['Forbidden', 403, 'invalid-key'],
  ['RateLimited', 429, 'rate-limit'],
  ['ServerError', 500, 'provider'],
  ['BadRequest', 400, 'bad-request'],
];

// TR-20: an HTTP failure maps to its error code.
test.each(statusCases)(
  'TestCreateOpenCodeProvider_%s_Rejected_MapsCode',
  async (_case, status, code) => {
    const fetch: Fetch = () => Promise.resolve(jsonResponse({ error: { message: 'x' } }, status));
    await expect(goProvider(fetch).translate(request)).rejects.toMatchObject({
      code,
    });
  },
);

// TR-20: a network rejection is a provider error.
test('TestCreateOpenCodeProvider_NetworkError_Rejected_MapsToProvider', async () => {
  const fetch: Fetch = () => Promise.reject(new TypeError('fetch failed'));
  await expect(goProvider(fetch).translate(request)).rejects.toMatchObject({ code: 'provider' });
});

// TR-20: a content-filter finish is a refusal, even with null content.
test('TestCreateOpenCodeProvider_ContentFilter_Rejected_AsRefused', async () => {
  const fetch: Fetch = () => Promise.resolve(chatReply(null, 'content_filter'));
  await expect(goProvider(fetch).translate(request)).rejects.toMatchObject({ code: 'refused' });
});

const malformedCases: Array<[string, Response]> = [
  ['NoChoice', jsonResponse({ choices: [] })],
  ['NullContent', chatReply(null)],
  ['NonJSON', chatReply('not json')],
  ['WrongShape', chatReply('{"translations":[{"id":1,"text":"訳"}]}')],
];

// TR-20: a malformed reply is a provider error.
test.each(malformedCases)(
  'TestCreateOpenCodeProvider_%sReply_Rejected_AsProvider',
  async (_case, response) => {
    const fetch: Fetch = () => Promise.resolve(response);
    await expect(goProvider(fetch).translate(request)).rejects.toMatchObject({ code: 'provider' });
  },
);

// NFR-PRIV-02, TR-35: the key is sent only in the Authorization header.
test('TestCreateOpenCodeProvider_APIKey_Sent_OnlyInAuthorizationHeader', async () => {
  const { fetch, calls } = recordingFetch(chatReply('{"translations":[]}'));
  await goProvider(fetch).translate(request);
  const call = calls[0];
  if (call === undefined) {
    throw new Error('no request was sent');
  }
  expect(new Headers(call.init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
  expect(call.url).not.toContain(apiKey);
  expect(call.init?.body as string).not.toContain(apiKey);
});

const retryAfterCases: Array<[string, string, number | undefined]> = [
  ['Seconds', '2', 2000],
  ['PastDate', 'Wed, 21 Oct 2015 07:28:00 GMT', 0],
  ['Invalid', 'soon', undefined],
];

// TR-18: Retry-After becomes retryAfterMs, from seconds or an HTTP date.
test.each(retryAfterCases)(
  'TestCreateOpenCodeProvider_%sRetryAfter_Rejected_CarriesDelay',
  async (_case, header, expected) => {
    const fetch: Fetch = () =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { message: 'x' } }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': header },
        }),
      );
    const error: unknown = await goProvider(fetch)
      .translate(request)
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'rate-limit' });
    expect((error as ProviderError).retryAfterMs).toBe(expected);
  },
);

// TR-18: a future Retry-After date becomes the remaining delay.
test('TestCreateOpenCodeProvider_FutureDateRetryAfter_Rejected_CarriesRemainingDelay', async () => {
  const header = new Date(Date.now() + 5000).toUTCString();
  const fetch: Fetch = () =>
    Promise.resolve(
      new Response(JSON.stringify({ error: { message: 'x' } }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': header },
      }),
    );
  const error: unknown = await goProvider(fetch)
    .translate(request)
    .catch((reason: unknown) => reason);
  const delay = (error as ProviderError).retryAfterMs;
  expect(delay).toBeDefined();
  expect(delay).toBeGreaterThan(0);
  expect(delay).toBeLessThanOrEqual(5000);
});

// TR-20, TR-59: a timeout abort maps to timeout without leaking the key or the prompt.
test('TestCreateOpenCodeProvider_TimeoutAbort_Rejected_AsTimeout', async () => {
  const controller = new AbortController();
  controller.abort(new DOMException('timed out', 'TimeoutError'));
  const fetch: Fetch = () => Promise.reject(controller.signal.reason);
  const error: unknown = await goProvider(fetch)
    .translate({ ...request, signal: controller.signal })
    .catch((reason: unknown) => reason);
  expect(error).toMatchObject({ code: 'timeout' });
  const message = (error as ProviderError).message;
  expect(message).not.toContain(apiKey);
  expect(message).not.toContain(prompt);
});

// TR-83: a user cancel is rethrown unchanged and is not a translation error.
test('TestCreateOpenCodeProvider_CancelAbort_Rejected_Rethrown', async () => {
  const controller = new AbortController();
  controller.abort();
  const fetch: Fetch = () => Promise.reject(controller.signal.reason);
  const error: unknown = await goProvider(fetch)
    .translate({ ...request, signal: controller.signal })
    .catch((reason: unknown) => reason);
  expect(error).not.toBeInstanceOf(ProviderError);
  expect(error).toBe(controller.signal.reason);
});

// NFR-PRIV-05, TR-35: a failure leaks neither the key nor the prompt.
const privacyCases: Array<[string, number]> = [
  ['BadRequest', 400],
  ['ServerError', 500],
];

test.each(privacyCases)(
  'TestCreateOpenCodeProvider_%sFailure_Rejected_MessageLeaksNothing',
  async (_case, status) => {
    const fetch: Fetch = () => Promise.resolve(jsonResponse({ error: { message: 'x' } }, status));
    const error: unknown = await goProvider(fetch)
      .translate(request)
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ProviderError);
    const message = (error as ProviderError).message;
    expect(message).not.toContain(apiKey);
    expect(message).not.toContain(prompt);
  },
);

// TR-111, TR-63: the model list goes to the profile with the key and returns the IDs.
test('TestCreateOpenCodeProviderListModels_GoProfile_Fetched_ReturnsIDs', async () => {
  const { fetch, calls } = recordingFetch(
    jsonResponse({ object: 'list', data: [{ id: 'model-1' }, { id: 'model-2' }] }),
  );
  await expect(goProvider(fetch).listModels()).resolves.toEqual(['model-1', 'model-2']);
  const call = calls[0];
  if (call === undefined) {
    throw new Error('no request was sent');
  }
  expect(calls).toHaveLength(1);
  expect(call.init?.method).toBe('GET');
  expect(call.url).toBe('https://opencode.ai/inference/go/v1/models');
  expect(new Headers(call.init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
});

// TR-111, TR-63: the Zen model list goes to its own base.
test('TestCreateOpenCodeProviderListModels_ZenProfile_Fetched_UsesZenURL', async () => {
  const { fetch, calls } = recordingFetch(jsonResponse({ data: [{ id: 'model-1' }] }));
  await expect(zenProvider(fetch).listModels()).resolves.toEqual(['model-1']);
  expect(calls[0]?.url).toBe('https://opencode.ai/inference/v1/models');
});

// TR-20, TR-64: a failed model list maps its status.
test.each(statusCases)(
  'TestCreateOpenCodeProviderListModels_%s_Rejected_MapsCode',
  async (_case, status, code) => {
    const fetch: Fetch = () => Promise.resolve(jsonResponse({ error: { message: 'x' } }, status));
    const models = goProvider(fetch).listModels();
    await expect(models).rejects.toMatchObject({ code });
  },
);

// TR-20, TR-64: a malformed model list is a provider error.
test('TestCreateOpenCodeProviderListModels_MalformedBody_Rejected_AsProvider', async () => {
  const fetch: Fetch = () => Promise.resolve(jsonResponse({ data: [{ name: 'x' }] }));
  const models = goProvider(fetch).listModels();
  await expect(models).rejects.toMatchObject({ code: 'provider' });
});

const profileCases: Array<[string, ProviderProfile, string]> = [
  ['Go', OPENCODE_GO_PROFILE, 'https://opencode.ai/inference/go'],
  ['Zen', OPENCODE_ZEN_PROFILE, 'https://opencode.ai/inference'],
];

const familyCases: Array<[string, ApiFamily, string, () => Response, string, string]> = [
  [
    'Chat',
    'chat-completions',
    'openai/v1/chat/completions',
    () => chatReply('{"translations":[]}'),
    'authorization',
    `Bearer ${apiKey}`,
  ],
  [
    'Responses',
    'responses',
    'openai/v1/responses',
    () => responsesReply('{"translations":[]}'),
    'authorization',
    `Bearer ${apiKey}`,
  ],
  [
    'Messages',
    'messages',
    'anthropic/v1/messages',
    () => messagesReply('{"translations":[]}'),
    'authorization',
    `Bearer ${apiKey}`,
  ],
  [
    'Google',
    'generate-content',
    'google/v1beta/models/model-1:generateContent',
    () => googleReply('{"translations":[]}'),
    'x-goog-api-key',
    apiKey,
  ],
];

// TR-112: each API family calls its own endpoint on each profile base and reads its own reply.
test.each(familyCases)(
  'TestCreateOpenCodeProvider_%sFamily_Sent_UsesFamilyEndpoint',
  async (_case, family, path, reply) => {
    for (const [profile, base] of profileCases.map(([, entry, url]) => [entry, url] as const)) {
      const { fetch, calls } = recordingFetch(reply());
      await expect(
        createOpenCodeProvider({
          profile,
          apiKey,
          fetch,
          resolveFamily: resolves(family),
        }).translate(request),
      ).resolves.toEqual({ translations: [] });
      expect(calls.map((call) => call.url)).toEqual([`${base}/${path}`]);
    }
  },
);

// TR-16, TR-19: no family sends a structured-output field; the prompt carries the shape.
test.each(familyCases)(
  'TestCreateOpenCodeProvider_%sFamily_Sent_HasNoStructuredOutputField',
  async (_case, family, _path, reply) => {
    const { fetch, calls } = recordingFetch(reply());
    await goProvider(fetch, { resolveFamily: resolves(family) }).translate(request);
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).not.toHaveProperty('response_format');
    expect(body).not.toHaveProperty('text.format');
    expect(body.generationConfig?.responseMimeType).toBeUndefined();
    expect(body.generationConfig?.responseSchema).toBeUndefined();
    expect(body).not.toHaveProperty('tools');
  },
);

// NFR-PRIV-02, TR-35: per family, the key is in its auth header and nowhere else.
test.each(familyCases)(
  'TestCreateOpenCodeProvider_%sFamily_Sent_KeyOnlyInAuthHeader',
  async (_case, family, _path, reply, header, value) => {
    const { fetch, calls } = recordingFetch(reply());
    await goProvider(fetch, { resolveFamily: resolves(family) }).translate(request);
    const call = calls[0];
    if (call === undefined) {
      throw new Error('no request was sent');
    }
    const headers = new Headers(call.init?.headers);
    expect(headers.get(header)).toBe(value);
    for (const [name, headerValue] of headers.entries()) {
      if (name !== header) {
        expect(headerValue).not.toContain(apiKey);
      }
    }
    expect(call.url).not.toContain(apiKey);
    expect(call.init?.body as string).not.toContain(apiKey);
  },
);

// TR-20, TR-59, TR-112: a stalled family lookup ends with the attempt timeout, not a hang.
test('TestCreateOpenCodeProvider_StalledLookup_TimeoutAborted_RejectedAsTimeout', async () => {
  const controller = new AbortController();
  const resolveFamily = (_model: string, signal?: AbortSignal): Promise<ApiFamily | null> =>
    new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  const fetch: Fetch = () => Promise.resolve(chatReply('{"translations":[]}'));
  const pending = goProvider(fetch, { resolveFamily }).translate({
    ...request,
    signal: controller.signal,
  });
  controller.abort(new DOMException('timed out', 'TimeoutError'));
  await expect(pending).rejects.toMatchObject({ code: 'timeout' });
});

const sessionCases: Array<[string, (fetch: Fetch) => Provider, string | null]> = [
  ['Go', (fetch) => goProvider(fetch, { sessionId: '202:0:f1' }), '202:0'],
  ['GoMultiDigitFollowUp', (fetch) => goProvider(fetch, { sessionId: '202:0:f12' }), '202:0'],
  ['Zen', (fetch) => zenProvider(fetch, { sessionId: '202:0' }), null],
];

// TR-112: Go carries one session per conversation, a follow-up sharing its batch; Zen carries none.
test.each(sessionCases)(
  'TestCreateOpenCodeProvider_%sProfile_Sent_SetsSessionHeader',
  async (_case, makeProvider, expected) => {
    const { fetch, calls } = recordingFetch(chatReply('{"translations":[]}'));
    await makeProvider(fetch).translate(request);
    expect(new Headers(calls[0]?.init?.headers).get('x-opencode-session')).toBe(expected);
  },
);

// TR-112: a model the list names no family for uses Chat Completions.
test('TestCreateOpenCodeProvider_NoFamily_Sent_UsesChatCompletions', async () => {
  const { fetch, calls } = recordingFetch(chatReply('{"translations":[]}'));
  await goProvider(fetch, { resolveFamily: () => Promise.resolve(null) }).translate(request);
  expect(calls[0]?.url).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions');
});

const apiCases: Array<[string, unknown, string]> = [
  ['Chat', { 'chat-completions': {} }, 'Chat'],
  ['Responses', { responses: {} }, 'Responses'],
  ['Messages', { messages: {} }, 'Messages'],
  ['Google', { 'generate-content': {} }, 'Google'],
  ['TwoFamilies', { messages: {}, 'chat-completions': {} }, 'Chat'],
  ['Malformed', 'not-an-object', 'Chat'],
  ['None', {}, 'Chat'],
  ['NullFamily', { 'chat-completions': null, responses: {} }, 'Responses'],
  ['FalseFamily', { 'chat-completions': false, messages: {} }, 'Messages'],
];

// TR-112, TR-63: the cached list's family decides the endpoint, tolerated per item.
test.each(apiCases)('TestOpenCodeEntry_%sAPI_Translated_UsesFamily', async (_case, api, family) => {
  const familyCase = familyCases.find(([name]) => name === family);
  if (familyCase === undefined) {
    throw new Error('missing family case');
  }
  const [, , path, reply] = familyCase;
  const urls: string[] = [];
  const fetch: Fetch = (input) => {
    const url = String(input);
    urls.push(url);
    return Promise.resolve(
      url.endsWith('/v1/models') ? jsonResponse({ data: [{ id: 'model-1', api }] }) : reply(),
    );
  };
  await OPENCODE_GO_ENTRY.createHandle({ fetch, modelListTtlMs: MODEL_LIST_CACHE_TTL_MS })
    .createProvider({ apiKey, requestId: 'r1' })
    .translate(request);
  expect(urls[1]).toBe(`https://opencode.ai/inference/go/${path}`);
});

/** Creates a Go handle over the given fetch. */
function goHandle(fetch: Fetch): ProviderHandle {
  return OPENCODE_GO_ENTRY.createHandle({ fetch, modelListTtlMs: MODEL_LIST_CACHE_TTL_MS });
}

// TR-63: an already-aborted family lookup keeps the cached list.
test('TestOpenCodeEntry_AlreadyAbortedLookup_Translated_KeepsCache', async () => {
  let calls = 0;
  const fetch: Fetch = () => {
    calls += 1;
    return Promise.resolve(
      jsonResponse({ data: [{ id: 'model-1', api: { 'chat-completions': {} } }] }),
    );
  };
  const handle = goHandle(fetch);
  await handle.listModels(apiKey);
  const controller = new AbortController();
  controller.abort();
  await expect(
    handle
      .createProvider({ apiKey, requestId: 'r1' })
      .translate({ ...request, signal: controller.signal }),
  ).rejects.toBeDefined();
  await handle.listModels(apiKey);
  expect(calls).toBe(1);
});

// TR-63: the model-list request carries a timeout signal.
test('TestOpenCodeEntry_ModelList_Requested_CarriesTimeoutSignal', async () => {
  const { fetch, calls } = recordingFetch(jsonResponse({ data: [{ id: 'm1' }] }));
  await goHandle(fetch).listModels(apiKey);
  expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
});

// TR-63: the handle caches its list until it is cleared.
test('TestOpenCodeHandleListModels_Cached_Cleared_Refetched', async () => {
  let calls = 0;
  const fetch: Fetch = () => {
    calls += 1;
    return Promise.resolve(jsonResponse({ data: [{ id: 'm1' }] }));
  };
  const handle = goHandle(fetch);
  await expect(handle.listModels(apiKey)).resolves.toEqual(['m1']);
  await expect(handle.listModels(apiKey)).resolves.toEqual(['m1']);
  expect(calls).toBe(1);
  handle.clearModels();
  await expect(handle.listModels(apiKey)).resolves.toEqual(['m1']);
  expect(calls).toBe(2);
});

// TR-63: concurrent reads share one fetch.
test('TestOpenCodeHandleListModels_Concurrent_Shared_OneFetch', async () => {
  const pending: Array<(value: Response) => void> = [];
  let calls = 0;
  const fetch: Fetch = () => {
    calls += 1;
    return new Promise((resolve) => pending.push(resolve));
  };
  const handle = goHandle(fetch);
  const first = handle.listModels(apiKey);
  const second = handle.listModels(apiKey);
  expect(pending).toHaveLength(1);
  pending[0]?.(jsonResponse({ data: [{ id: 'm1' }] }));
  await expect(first).resolves.toEqual(['m1']);
  await expect(second).resolves.toEqual(['m1']);
  expect(calls).toBe(1);
});

// TR-112: a list that cannot be read falls back to Chat Completions.
test('TestOpenCodeHandleTranslate_ListUnreadable_FellBack_ChatURL', async () => {
  const urls: string[] = [];
  const fetch: Fetch = (input) => {
    const url = String(input);
    urls.push(url);
    return Promise.resolve(
      url.endsWith('/v1/models')
        ? new Response('', { status: 500 })
        : chatReply('{"translations":[]}'),
    );
  };
  await goHandle(fetch).createProvider({ apiKey, requestId: 'r1' }).translate(request);
  expect(urls[1]).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions');
});

// TR-83, TR-63: a cancelled lookup keeps the shared list for another reader.
test('TestOpenCodeHandleTranslate_LookupCancelled_Sent_KeepsSharedList', async () => {
  let listCalls = 0;
  let resolveList: (value: Response) => void = () => {};
  const fetch: Fetch = (input) => {
    if (!String(input).endsWith('/v1/models')) {
      return Promise.resolve(chatReply('{"translations":[]}'));
    }
    listCalls += 1;
    return new Promise((resolve) => {
      resolveList = resolve;
    });
  };
  const handle = goHandle(fetch);
  const controller = new AbortController();
  const pending = handle
    .createProvider({ apiKey, requestId: 'r1' })
    .translate({ ...request, signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toBeInstanceOf(DOMException);
  resolveList(jsonResponse({ data: [{ id: 'model-1', api: { messages: {} } }] }));
  await expect(handle.listModels(apiKey)).resolves.toEqual(['model-1']);
  expect(listCalls).toBe(1);
});

// FR-KEY-03, TR-63, TR-118: a provider whose model-list generation is stale does not repopulate the shared cache.
test('TestOpenCodeHandleTranslate_ClearedAfterProvider_Translated_DoesNotCacheSharedList', async () => {
  let listCalls = 0;
  let current = true;
  const fetch: Fetch = (input) => {
    if (String(input).endsWith('/v1/models')) {
      listCalls += 1;
      return Promise.resolve(jsonResponse({ data: [{ id: 'model-1', api: { messages: {} } }] }));
    }
    return Promise.resolve(messagesReply('{"translations":[]}'));
  };
  const handle = goHandle(fetch);
  const provider = handle.createProvider({
    apiKey,
    requestId: 'r1',
    isModelListCurrent: () => current,
  });
  handle.clearModels();
  current = false;
  await expect(provider.translate(request)).resolves.toEqual({ translations: [] });
  await expect(handle.listModels(apiKey)).resolves.toEqual(['model-1']);
  expect(listCalls).toBe(2);
});

// TR-83, TR-112: one request's cancel does not cost another request its family.
test('TestOpenCodeHandleTranslate_FirstLookupCancelled_Second_KeptFamily', async () => {
  const urls: string[] = [];
  let resolveList: (value: Response) => void = () => {};
  const fetch: Fetch = (input) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith('/v1/models')) {
      return new Promise((resolve) => {
        resolveList = resolve;
      });
    }
    if (url.includes('/anthropic/v1/messages')) {
      return Promise.resolve(
        jsonResponse({
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'model-1',
          content: [{ type: 'text', text: '{"translations":[]}' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    }
    return Promise.resolve(chatReply('{"translations":[]}'));
  };
  const handle = goHandle(fetch);
  const controller = new AbortController();
  const first = handle
    .createProvider({ apiKey, requestId: 'r1' })
    .translate({ ...request, signal: controller.signal });
  const second = handle.createProvider({ apiKey, requestId: 'r2' }).translate(request);
  controller.abort();
  await expect(first).rejects.toBeInstanceOf(DOMException);
  resolveList(jsonResponse({ data: [{ id: 'model-1', api: { messages: {} } }] }));
  await expect(second).resolves.toEqual({ translations: [] });
  expect(urls).toContain('https://opencode.ai/inference/go/anthropic/v1/messages');
  expect(urls).not.toContain('https://opencode.ai/inference/go/openai/v1/chat/completions');
});

// TR-112: the handle maps the request ID to the Go session header, a follow-up sharing it.
test('TestProviderHandleCreateProvider_RequestID_Sent_SessionHeader', async () => {
  const sessions: Array<string | null> = [];
  const fetch: Fetch = (input, init) => {
    if (String(input).endsWith('/v1/models')) {
      return Promise.resolve(jsonResponse({ data: [{ id: 'model-1' }] }));
    }
    sessions.push(new Headers(init?.headers).get('x-opencode-session'));
    return Promise.resolve(chatReply('{"translations":[]}'));
  };
  await goHandle(fetch).createProvider({ apiKey, requestId: 'r1:f1' }).translate(request);
  expect(sessions).toEqual(['r1']);
});
