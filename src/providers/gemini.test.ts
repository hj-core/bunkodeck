import { APICallError } from 'ai';
import { expect, test, vi } from 'vitest';
import { ProviderError, type ProviderErrorCode } from '@/domain/failure';
import type { Provider, ProviderMessage, ProviderRequest } from '@/domain/provider';
import {
  createGeminiProvider,
  GEMINI_ENTRY,
  GEMINI_PROFILE,
  toGeminiProviderError,
} from './gemini';
import type { Fetch } from './types';
import { MODEL_LIST_CACHE_TTL_MS } from './types';

const prompt = 'この段落を翻訳してください。';
const request: ProviderRequest = {
  model: 'gemini-2.5-flash',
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

/** Builds a Gemini reply with the given text parts and finish reason. */
function geminiReply(parts: string[], finishReason?: string): Response {
  return jsonResponse({
    candidates: [{ content: { parts: parts.map((text) => ({ text })) }, finishReason }],
  });
}

/** A fetch that returns the queued responses and records each call. */
function recordingFetch(responses: Response[]): {
  fetch: Fetch;
  calls: Array<{ url: string; init: RequestInit | undefined }>;
} {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  return {
    calls,
    fetch: (input, init) => {
      calls.push({ url: String(input), init });
      const response = responses.shift();
      return response === undefined
        ? Promise.reject(new Error('no response'))
        : Promise.resolve(response);
    },
  };
}

/** Creates a Gemini provider with the given fetch. */
function geminiProvider(fetch: Fetch): Provider {
  return createGeminiProvider({ profile: GEMINI_PROFILE, apiKey, fetch });
}

// TR-113: the Gemini profile has its own provider ID and base URL.
test('TestGeminiProfile_Entry_Read_HasIDAndBaseURL', () => {
  expect(GEMINI_PROFILE).toEqual({
    id: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
  });
});

// TR-113: the request goes to the model path with the key header and the prompt.
test('TestCreateGeminiProvider_Request_Built_UsesModelHeaderAndPrompt', async () => {
  const { fetch, calls } = recordingFetch([geminiReply(['{"translations":[]}'])]);
  await geminiProvider(fetch).translate(request);
  const call = calls[0];
  if (call === undefined) {
    throw new Error('no request was sent');
  }
  expect(call.url).toBe(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
  );
  expect(call.init?.method).toBe('POST');
  const headers = new Headers(call.init?.headers);
  expect(headers.get('x-goog-api-key')).toBe(apiKey);
  expect(headers.get('content-type')).toBe('application/json');
  const body = JSON.parse(call.init?.body as string);
  expect(body.contents).toEqual([{ role: 'user', parts: [{ text: prompt }] }]);
  expect(body.generationConfig?.responseMimeType).toBeUndefined();
  expect(body.generationConfig?.responseSchema).toBeUndefined();
});

// TR-17: the adapter sends every message of the conversation in order, the assistant as the model role.
test('TestCreateGeminiProvider_Conversation_Sent_MapsAssistantToModel', async () => {
  const messages: ProviderMessage[] = [
    { role: 'user', content: '最初。' },
    { role: 'assistant', content: '{"translations":[]}' },
    { role: 'user', content: '続き。' },
  ];
  const { fetch, calls } = recordingFetch([geminiReply(['{"translations":[]}'])]);
  await geminiProvider(fetch).translate({ ...request, messages });
  const body = JSON.parse(calls[0]?.init?.body as string);
  expect(body.contents.map((content: { role: string }) => content.role)).toEqual([
    'user',
    'model',
    'user',
  ]);
});

// TR-83: the request carries its abort signal to fetch.
test('TestCreateGeminiProvider_Signal_Sent_ReachesFetch', async () => {
  const { fetch, calls } = recordingFetch([geminiReply(['{"translations":[]}'])]);
  const signal = new AbortController().signal;
  await geminiProvider(fetch).translate({ ...request, signal });
  expect(calls[0]?.init?.signal).toBe(signal);
});

// TR-16: the model's parts are joined and become the provider reply.
test('TestCreateGeminiProvider_ValidReply_PartsJoined_ReturnsTranslations', async () => {
  const fetch: Fetch = () =>
    Promise.resolve(geminiReply(['{"translations":[', '{"id":"1:0","text":"訳文"}]}']));
  await expect(geminiProvider(fetch).translate(request)).resolves.toEqual({
    translations: [{ id: '1:0', text: '訳文' }],
  });
});

const refusalCases: Array<[string, Response]> = [
  ['Blocked', jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } })],
  ['Safety', geminiReply(['text'], 'SAFETY')],
  ['Recitation', geminiReply(['text'], 'RECITATION')],
  ['Blocklist', geminiReply(['text'], 'BLOCKLIST')],
  ['ProhibitedContent', geminiReply(['text'], 'PROHIBITED_CONTENT')],
  ['SPII', geminiReply(['text'], 'SPII')],
  ['ImageSafety', geminiReply(['text'], 'IMAGE_SAFETY')],
];

// TR-20, FR-ERR-02: a safety refusal or block is a refusal, whatever the content.
test.each(refusalCases)(
  'TestCreateGeminiProvider_%s_Rejected_AsRefused',
  async (_case, response) => {
    const fetch: Fetch = () => Promise.resolve(response);
    await expect(geminiProvider(fetch).translate(request)).rejects.toMatchObject({
      code: 'refused',
    });
  },
);

const failureCases: Array<[string, Response]> = [
  ['NoCandidate', jsonResponse({})],
  ['EmptyText', geminiReply([''])],
  ['NonJSONContent', geminiReply(['not json'])],
  ['WrongEnvelope', jsonResponse({ candidates: 'x' })],
];

// TR-20: a missing candidate, an empty text or a malformed reply is a provider error.
test.each(failureCases)(
  'TestCreateGeminiProvider_%s_Rejected_MapsProviderError',
  async (_case, response) => {
    const fetch: Fetch = () => Promise.resolve(response);
    await expect(geminiProvider(fetch).translate(request)).rejects.toMatchObject({
      code: 'provider',
    });
  },
);

const statusCases: Array<[string, number, ProviderErrorCode]> = [
  ['Unauthorized', 401, 'invalid-key'],
  ['Forbidden', 403, 'invalid-key'],
  ['RateLimited', 429, 'rate-limit'],
  ['BadRequest', 400, 'bad-request'],
  ['ServerError', 500, 'provider'],
];

// TR-20: an HTTP failure maps to its error code.
test.each(statusCases)(
  'TestCreateGeminiProvider_%s_Rejected_MapsCode',
  async (_case, status, code) => {
    const fetch: Fetch = () => Promise.resolve(jsonResponse({ error: { message: 'x' } }, status));
    await expect(geminiProvider(fetch).translate(request)).rejects.toMatchObject({ code });
  },
);

// TR-20, FR-ERR-01: a 400 carrying API_KEY_INVALID is an invalid key, not a bad request.
test('TestCreateGeminiProvider_InvalidKey400_Rejected_AsInvalidKey', async () => {
  const fetch: Fetch = () =>
    Promise.resolve(
      jsonResponse(
        {
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            details: [{ reason: 'API_KEY_INVALID' }],
          },
        },
        400,
      ),
    );
  await expect(geminiProvider(fetch).translate(request)).rejects.toMatchObject({
    code: 'invalid-key',
  });
});

/** Builds a Gemini API call error carrying a body marker and the key, to prove they never surface. */
function apiError(options: {
  status?: number;
  headers?: Record<string, string>;
  data?: unknown;
  body?: string;
}): APICallError {
  return new APICallError({
    message: 'failed',
    url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    requestBodyValues: { contents: [{ role: 'user', parts: [{ text: prompt }] }] },
    statusCode: options.status,
    responseHeaders: options.headers,
    responseBody: options.body ?? `body-marker ${apiKey}`,
    data: options.data,
  });
}

// TR-20: a 400 whose Gemini data names an invalid key is an invalid key.
test('TestToGeminiProviderError_InvalidKeyData_Mapped_InvalidKey', () => {
  const data = { error: { details: [{ reason: 'API_KEY_INVALID' }] } };
  expect(toGeminiProviderError(apiError({ status: 400, data }))).toMatchObject({
    code: 'invalid-key',
  });
});

// TR-20, TR-35: a Gemini invalid key named only in the response body still maps, without the body.
test('TestToGeminiProviderError_InvalidKeyBody_Mapped_InvalidKey', () => {
  const error = apiError({
    status: 400,
    body: `{"error":{"message":"body-marker ${apiKey}","details":[{"reason":"API_KEY_INVALID"}]}}`,
  });
  const mapped = toGeminiProviderError(error);
  expect(mapped).toMatchObject({ code: 'invalid-key' });
  expect(mapped.message).not.toContain('body-marker');
  expect(mapped.message).not.toContain(apiKey);
  expect(mapped.message).not.toContain(prompt);
});

// TR-18: Retry-After becomes retryAfterMs.
test('TestCreateGeminiProvider_RateLimitRetryAfter_Rejected_CarriesDelay', async () => {
  const fetch: Fetch = () =>
    Promise.resolve(new Response('', { status: 429, headers: { 'retry-after': '2' } }));
  const error: unknown = await geminiProvider(fetch)
    .translate(request)
    .catch((reason: unknown) => reason);
  expect(error).toMatchObject({ code: 'rate-limit', retryAfterMs: 2000 });
});

// TR-113, TR-63: the model list follows both pages, keeps generateContent models and strips the prefix.
test('TestCreateGeminiProvider_ModelList_TwoPages_FilteredAndStripped', async () => {
  const { fetch, calls } = recordingFetch([
    jsonResponse({
      models: [
        { name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embedding-a', supportedGenerationMethods: ['embedContent'] },
      ],
      nextPageToken: 'p2',
    }),
    jsonResponse({
      models: [
        { name: 'models/gemini-b', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      ],
    }),
  ]);
  await expect(geminiProvider(fetch).listModels()).resolves.toEqual(['gemini-a', 'gemini-b']);
  expect(calls).toHaveLength(2);
  expect(calls[1]?.url).toContain('pageToken=p2');
});

// TR-20: a model-list HTTP failure maps to its error code.
test('TestCreateGeminiProvider_ModelListError_Rejected_MapsCode', async () => {
  const fetch: Fetch = () => Promise.resolve(new Response('', { status: 500 }));
  await expect(geminiProvider(fetch).listModels()).rejects.toMatchObject({ code: 'provider' });
});

// TR-113, TR-63: the model-list request carries a timeout signal.
test('TestCreateGeminiProvider_ModelList_Requested_CarriesTimeoutSignal', async () => {
  const { fetch, calls } = recordingFetch([jsonResponse({ models: [] })]);
  await geminiProvider(fetch).listModels();
  expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
});

// TR-20: a list that never stops paging is rejected as a provider error rather than hanging.
test('TestCreateGeminiProvider_ModelListEndlessPages_Rejected_AsProvider', async () => {
  const fetch: Fetch = () => Promise.resolve(jsonResponse({ models: [], nextPageToken: 'again' }));
  await expect(geminiProvider(fetch).listModels()).rejects.toMatchObject({ code: 'provider' });
});

// TR-20: a list request that times out maps to the timeout code.
test('TestCreateGeminiProvider_ModelListTimeout_Rejected_AsTimeout', async () => {
  vi.useFakeTimers();
  try {
    const fetch: Fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      });
    const settled = geminiProvider(fetch)
      .listModels()
      .catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    expect(await settled).toMatchObject({ code: 'timeout' });
  } finally {
    vi.useRealTimers();
  }
});

// TR-20: a malformed model list is a provider error.
test('TestCreateGeminiProvider_ModelListMalformed_Rejected_AsProvider', async () => {
  const fetch: Fetch = () => Promise.resolve(jsonResponse({ models: 'x' }));
  await expect(geminiProvider(fetch).listModels()).rejects.toMatchObject({ code: 'provider' });
});

// NFR-PRIV-02, TR-35: the key is sent only in the header, never in the URL or the body.
test('TestCreateGeminiProvider_APIKey_Sent_OnlyInHeader', async () => {
  const { fetch, calls } = recordingFetch([geminiReply(['{"translations":[]}'])]);
  await geminiProvider(fetch).translate(request);
  const call = calls[0];
  if (call === undefined) {
    throw new Error('no request was sent');
  }
  expect(call.url).not.toContain(apiKey);
  expect(call.init?.body as string).not.toContain(apiKey);
});

// NFR-PRIV-05, TR-35: a failure logs nothing and its message carries no key or prompt.
test('TestCreateGeminiProvider_Failure_Reported_LogsNothing', async () => {
  const spies = (['log', 'info', 'warn', 'error'] as const).map((method) =>
    vi.spyOn(console, method),
  );
  try {
    const fetch: Fetch = () => Promise.reject(new TypeError('fetch failed'));
    const error: unknown = await geminiProvider(fetch)
      .translate(request)
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).message).not.toContain(apiKey);
    expect((error as ProviderError).message).not.toContain(prompt);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
});

// TR-63: the Gemini handle caches its list until it is cleared.
test('TestGeminiHandleListModels_Cached_Cleared_Refetched', async () => {
  let calls = 0;
  const fetch: Fetch = () => {
    calls += 1;
    return Promise.resolve(
      jsonResponse({
        models: [{ name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] }],
      }),
    );
  };
  const handle = GEMINI_ENTRY.createHandle({ fetch, modelListTtlMs: MODEL_LIST_CACHE_TTL_MS });
  await expect(handle.listModels(apiKey)).resolves.toEqual(['gemini-a']);
  await expect(handle.listModels(apiKey)).resolves.toEqual(['gemini-a']);
  expect(calls).toBe(1);
  handle.clearModels();
  await expect(handle.listModels(apiKey)).resolves.toEqual(['gemini-a']);
  expect(calls).toBe(2);
});

// TR-63: a provider handle uses the TTL it is created with.
test('TestGeminiHandleListModels_TTLExpired_Listed_Refetched', async () => {
  let clock = 0;
  let calls = 0;
  const fetch: Fetch = () => {
    calls += 1;
    return Promise.resolve(
      jsonResponse({
        models: [{ name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] }],
      }),
    );
  };
  const handle = GEMINI_ENTRY.createHandle({
    fetch,
    now: () => clock,
    modelListTtlMs: 1000,
  });
  await expect(handle.listModels(apiKey)).resolves.toEqual(['gemini-a']);
  clock = 999;
  await expect(handle.listModels(apiKey)).resolves.toEqual(['gemini-a']);
  expect(calls).toBe(1);
  clock = 1000;
  await expect(handle.listModels(apiKey)).resolves.toEqual(['gemini-a']);
  expect(calls).toBe(2);
});
