import { AISDKError, RetryError } from 'ai';
import { expect, test, vi } from 'vitest';
import { ProviderError, type ProviderErrorCode } from '@/domain/failure';
import type { Provider, ProviderMessage, ProviderRequest } from '@/domain/provider';
import type { Fetch } from './types';
import { MODEL_LIST_CACHE_TTL_MS } from './types';
import {
  createVercelProvider,
  toVercelProviderError,
  VERCEL_ENTRY,
  VERCEL_PROFILE,
} from './vercel';

const prompt = 'この段落を翻訳してください。';
const request: ProviderRequest = {
  model: 'openai/gpt-test',
  messages: [{ role: 'user', content: prompt }],
};
const apiKey = 'sk-placeholder-key';

/** Builds a JSON response. */
function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** Builds a Gateway language-model reply with the given text and unified finish reason. */
function gatewayReply(text: string, unified: 'stop' | 'content-filter' = 'stop'): Response {
  return jsonResponse({
    content: unified === 'content-filter' ? [] : [{ type: 'text', text }],
    finishReason: { unified, raw: unified === 'stop' ? 'stop' : 'content_filter' },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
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

/** Creates a Vercel provider with the given fetch. */
function vercelProvider(fetch: Fetch): Provider {
  return createVercelProvider({ profile: VERCEL_PROFILE, apiKey, fetch });
}

// TR-114: the Vercel profile has its provider ID and base origin.
test('TestVercelProfile_Entry_Read_HasIDAndBaseURL', () => {
  expect(VERCEL_PROFILE).toEqual({
    id: 'vercel',
    baseUrl: 'https://ai-gateway.vercel.sh',
  });
});

// TR-114, TR-04, NFR-PRIV-02: the translation request goes to the Gateway base with the stored Bearer credential and no structured-output field.
test('TestCreateVercelProvider_Request_Built_UsesGatewayAndPrompt', async () => {
  const { fetch, calls } = recordingFetch([gatewayReply('{"translations":[]}')]);
  await vercelProvider(fetch).translate(request);
  const call = calls[0];
  if (call === undefined) {
    throw new Error('no request was sent');
  }
  expect(call.url).toBe('https://ai-gateway.vercel.sh/v4/ai/language-model');
  expect(call.init?.method).toBe('POST');
  const headers = new Headers(call.init?.headers);
  expect(headers.get('authorization')).toBe(`Bearer ${apiKey}`);
  expect(headers.get('ai-language-model-id')).toBe('openai/gpt-test');
  expect(headers.get('ai-gateway-auth-method')).toBe('api-key');
  const body = JSON.parse(call.init?.body as string) as Record<string, unknown>;
  expect(body).toHaveProperty('prompt');
  expect(JSON.stringify(body)).toContain(prompt);
  expect(body).not.toHaveProperty('responseFormat');
  expect(body).not.toHaveProperty('response_format');
  expect(body).not.toHaveProperty('responseSchema');
  expect(body).not.toHaveProperty('responseMimeType');
});

// TR-17: the adapter sends every message of the conversation in order.
test('TestCreateVercelProvider_Conversation_Sent_KeepsRoles', async () => {
  const messages: ProviderMessage[] = [
    { role: 'user', content: '最初。' },
    { role: 'assistant', content: '{"translations":[]}' },
    { role: 'user', content: '続き。' },
  ];
  const { fetch, calls } = recordingFetch([gatewayReply('{"translations":[]}')]);
  await vercelProvider(fetch).translate({ ...request, messages });
  const body = JSON.parse(calls[0]?.init?.body as string) as {
    prompt: Array<{ role: string }>;
  };
  expect(body.prompt.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
});

// TR-83: the request carries its abort signal to fetch.
test('TestCreateVercelProvider_Signal_Sent_ReachesFetch', async () => {
  const { fetch, calls } = recordingFetch([gatewayReply('{"translations":[]}')]);
  const signal = new AbortController().signal;
  await vercelProvider(fetch).translate({ ...request, signal });
  expect(calls[0]?.init?.signal).toBe(signal);
});

// TR-16: the model's text becomes the provider reply.
test('TestCreateVercelProvider_ValidReply_TextParsed_ReturnsTranslations', async () => {
  const fetch: Fetch = () =>
    Promise.resolve(gatewayReply('{"translations":[{"id":"1:0","text":"訳文"}]}'));
  await expect(vercelProvider(fetch).translate(request)).resolves.toEqual({
    translations: [{ id: '1:0', text: '訳文' }],
  });
});

// TR-20, FR-ERR-02: a content-filter finish reason is a refusal.
test('TestCreateVercelProvider_ContentFilter_Rejected_AsRefused', async () => {
  const fetch: Fetch = () => Promise.resolve(gatewayReply('text', 'content-filter'));
  await expect(vercelProvider(fetch).translate(request)).rejects.toMatchObject({
    code: 'refused',
  });
});

const statusCases: Array<[string, number, ProviderErrorCode]> = [
  ['Unauthorized', 401, 'invalid-key'],
  ['Forbidden', 403, 'invalid-key'],
  ['RateLimited', 429, 'rate-limit'],
  ['BadRequest', 400, 'bad-request'],
  ['NotFound', 404, 'bad-request'],
  ['ServerError', 500, 'provider'],
];

// TR-20: a Gateway HTTP failure maps to its provider error code.
test.each(statusCases)(
  'TestCreateVercelProvider_%sStatus_Rejected_MapsCode',
  async (_case, status, code) => {
    const fetch: Fetch = () => Promise.resolve(jsonResponse({}, status));
    await expect(vercelProvider(fetch).translate(request)).rejects.toMatchObject({ code });
  },
);

// TR-20, TR-35, FR-ERR-01: a Gateway authentication error body maps to an invalid key without leaking its body.
test('TestCreateVercelProvider_AuthenticationErrorBody_Rejected_AsInvalidKey', async () => {
  const fetch: Fetch = () =>
    Promise.resolve(
      jsonResponse(
        {
          error: {
            message: `invalid credential ${apiKey} ${prompt}`,
            type: 'authentication_error',
          },
        },
        401,
      ),
    );
  const error: unknown = await vercelProvider(fetch)
    .translate(request)
    .catch((reason: unknown) => reason);
  expect(error).toMatchObject({ code: 'invalid-key' });
  expect((error as ProviderError).message).not.toContain(apiKey);
  expect((error as ProviderError).message).not.toContain(prompt);
  expect((error as ProviderError).message).not.toContain('invalid credential');
});

// TR-20, TR-35: the production wrapped Gateway authentication shape maps to an invalid key with a safe status message.
test('TestToVercelProviderError_GatewayProductionAuth_Mapped_InvalidKey', () => {
  const failure = new AISDKError({ name: 'GatewayError', message: 'body-marker' });
  const mapped = toVercelProviderError(failure);
  expect(mapped).toMatchObject({
    code: 'invalid-key',
    message: 'provider request failed: 401',
  });
  expect(mapped.message).not.toContain('body-marker');
});

// TR-20, TR-35: an arbitrary non-AI error named GatewayError does not map to invalid-key.
test('TestToVercelProviderError_ArbitraryGatewayNamedError_Mapped_Provider', () => {
  const failure = Object.assign(new Error('body-marker'), { name: 'GatewayError' });
  const mapped = toVercelProviderError(failure);
  expect(mapped).toMatchObject({ code: 'provider' });
  expect(mapped.message).not.toContain('body-marker');
});

// TR-20: a Gateway timeout without a numeric status maps to timeout, not the generic provider error.
test('TestToVercelProviderError_GatewayTimeoutNoStatus_Mapped_Timeout', () => {
  const failure = Object.assign(new Error('body-marker'), {
    name: 'GatewayTimeoutError',
    type: 'timeout_error',
  });
  const mapped = toVercelProviderError(failure);
  expect(mapped).toMatchObject({ code: 'timeout', message: 'provider request failed: 408' });
  expect(mapped.message).not.toContain('body-marker');
});

// TR-20: a RetryError wrapping a Gateway authentication failure is unwrapped to invalid-key.
test('TestToVercelProviderError_RetryErrorGatewayAuth_Mapped_UnwrapsLastError', () => {
  const failure = new RetryError({
    message: 'failed after 3 attempts',
    reason: 'maxRetriesExceeded',
    errors: [new Error('first'), new AISDKError({ name: 'GatewayError', message: 'body-marker' })],
  });
  const mapped = toVercelProviderError(failure);
  expect(mapped).toMatchObject({
    code: 'invalid-key',
    message: 'provider request failed: 401',
  });
  expect(mapped.message).not.toContain('body-marker');
});

// TR-18: a Gateway Retry-After becomes retryAfterMs.
test('TestCreateVercelProvider_RateLimitRetryAfter_Rejected_CarriesDelay', async () => {
  const fetch: Fetch = () => Promise.resolve(jsonResponse({}, 429, { 'retry-after': '2' }));
  const error: unknown = await vercelProvider(fetch)
    .translate(request)
    .catch((reason: unknown) => reason);
  expect(error).toMatchObject({ code: 'rate-limit', retryAfterMs: 2000 });
});

// TR-16, TR-20: malformed reply JSON is a provider error.
test('TestCreateVercelProvider_MalformedReply_Rejected_AsProvider', async () => {
  const fetch: Fetch = () => Promise.resolve(gatewayReply('not json'));
  await expect(vercelProvider(fetch).translate(request)).rejects.toMatchObject({
    code: 'provider',
  });
});

// TR-115, TR-63: the model list uses the REST endpoint, Bearer auth and the tolerant language/text filter.
test('TestCreateVercelProvider_ModelList_Fetched_FilteredToLanguageText', async () => {
  const { fetch, calls } = recordingFetch([
    jsonResponse({
      data: [
        { id: 'lang', type: 'language', modalities: { output: ['text', 'image'] } },
        { id: 'absent' },
        { id: 'lang-no-modalities', type: 'language' },
        { id: 'text-image', type: 'language', modalities: { output: ['image', 'text'] } },
        { id: 'embedding', type: 'embedding' },
        { id: 'reranking', type: 'reranking' },
        { id: 'image', type: 'image' },
        { id: 'video', type: 'video' },
        { id: 'speech', type: 'speech' },
        { id: 'transcription', type: 'transcription' },
        { id: 'realtime', type: 'realtime' },
        { id: 'language-image-only', type: 'language', modalities: { output: ['image'] } },
        { id: 'absent-image-only', modalities: { output: ['image'] } },
      ],
    }),
  ]);
  await expect(vercelProvider(fetch).listModels()).resolves.toEqual([
    'lang',
    'absent',
    'lang-no-modalities',
    'text-image',
  ]);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe('https://ai-gateway.vercel.sh/v1/models');
  expect(calls[0]?.init?.method).toBe('GET');
  expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
});

const listStatusCases: Array<[string, number, ProviderErrorCode]> = [
  ['Unauthorized', 401, 'invalid-key'],
  ['Forbidden', 403, 'invalid-key'],
  ['RateLimited', 429, 'rate-limit'],
  ['BadRequest', 400, 'bad-request'],
  ['ServerError', 500, 'provider'],
];

// TR-20, TR-64: a model-list HTTP failure maps to its provider error code.
test.each(listStatusCases)(
  'TestCreateVercelProvider_ModelList%sStatus_Rejected_MapsCode',
  async (_case, status, code) => {
    const fetch: Fetch = () => Promise.resolve(jsonResponse({}, status));
    await expect(vercelProvider(fetch).listModels()).rejects.toMatchObject({ code });
  },
);

// TR-18: a model-list rate limit carries Retry-After.
test('TestCreateVercelProvider_ModelListRateLimit_Rejected_CarriesDelay', async () => {
  const fetch: Fetch = () => Promise.resolve(jsonResponse({}, 429, { 'retry-after': '3' }));
  await expect(vercelProvider(fetch).listModels()).rejects.toMatchObject({
    code: 'rate-limit',
    retryAfterMs: 3000,
  });
});

// TR-20: a malformed model list is a provider error.
test('TestCreateVercelProvider_ModelListMalformed_Rejected_AsProvider', async () => {
  const fetch: Fetch = () => Promise.resolve(jsonResponse({ data: 'x' }));
  await expect(vercelProvider(fetch).listModels()).rejects.toMatchObject({
    code: 'provider',
  });
});

// TR-20: a model-list request that times out maps to the timeout code.
test('TestCreateVercelProvider_ModelListTimeout_Rejected_AsTimeout', async () => {
  vi.useFakeTimers();
  try {
    const fetch: Fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      });
    const settled = vercelProvider(fetch)
      .listModels()
      .catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    expect(await settled).toMatchObject({ code: 'timeout' });
  } finally {
    vi.useRealTimers();
  }
});

// NFR-PRIV-02, TR-35: the key is sent only in the Authorization header, never in the URL or body.
test('TestCreateVercelProvider_APIKey_Sent_OnlyInAuthorizationHeader', async () => {
  const { fetch, calls } = recordingFetch([
    gatewayReply('{"translations":[]}'),
    jsonResponse({ data: [] }),
  ]);
  const provider = vercelProvider(fetch);
  await provider.translate(request);
  await provider.listModels();
  for (const call of calls) {
    expect(call.url).not.toContain(apiKey);
    expect((call.init?.body as string | undefined) ?? '').not.toContain(apiKey);
    expect(new Headers(call.init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
  }
});

// TR-114, TR-24, NFR-PRIV-02: a configured Gateway environment key is ignored when the stored credential is passed.
test('TestCreateVercelProvider_EnvironmentKeySet_Sent_UsesStoredCredential', async () => {
  const previous = process.env.AI_GATEWAY_API_KEY;
  process.env.AI_GATEWAY_API_KEY = 'sk-env-other-9999';
  try {
    const { fetch, calls } = recordingFetch([gatewayReply('{"translations":[]}')]);
    await vercelProvider(fetch).translate(request);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.startsWith('https://ai-gateway.vercel.sh/')).toBe(true);
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${apiKey}`);
    expect(JSON.stringify(calls[0]?.init?.headers)).not.toContain('sk-env-other-9999');
  } finally {
    if (previous === undefined) {
      delete process.env.AI_GATEWAY_API_KEY;
    } else {
      process.env.AI_GATEWAY_API_KEY = previous;
    }
  }
});

// NFR-PRIV-05, TR-35: a failure logs nothing and its message carries no key, prompt or body.
test('TestCreateVercelProvider_Failure_Reported_LogsNothing', async () => {
  const spies = (['log', 'info', 'warn', 'error'] as const).map((method) =>
    vi.spyOn(console, method),
  );
  try {
    const fetch: Fetch = () =>
      Promise.resolve(
        jsonResponse(
          {
            error: {
              message: `body-marker ${apiKey} ${prompt}`,
              type: 'internal_server_error',
            },
          },
          500,
        ),
      );
    const error: unknown = await vercelProvider(fetch)
      .translate(request)
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).message).not.toContain(apiKey);
    expect((error as ProviderError).message).not.toContain(prompt);
    expect((error as ProviderError).message).not.toContain('body-marker');
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
});

// TR-63: the Vercel handle caches its list until it is cleared.
test('TestVercelHandleListModels_Cached_Cleared_Refetched', async () => {
  let calls = 0;
  const fetch: Fetch = () => {
    calls += 1;
    return Promise.resolve(jsonResponse({ data: [{ id: 'lang', type: 'language' }] }));
  };
  const handle = VERCEL_ENTRY.createHandle({ fetch, modelListTtlMs: MODEL_LIST_CACHE_TTL_MS });
  await expect(handle.listModels(apiKey)).resolves.toEqual(['lang']);
  await expect(handle.listModels(apiKey)).resolves.toEqual(['lang']);
  expect(calls).toBe(1);
  handle.clearModels();
  await expect(handle.listModels(apiKey)).resolves.toEqual(['lang']);
  expect(calls).toBe(2);
});

// TR-63: the Vercel handle uses the TTL it is created with.
test('TestVercelHandleListModels_TTLExpired_Listed_Refetched', async () => {
  let clock = 0;
  let calls = 0;
  const fetch: Fetch = () => {
    calls += 1;
    return Promise.resolve(jsonResponse({ data: [{ id: 'lang', type: 'language' }] }));
  };
  const handle = VERCEL_ENTRY.createHandle({
    fetch,
    now: () => clock,
    modelListTtlMs: 1000,
  });
  await expect(handle.listModels(apiKey)).resolves.toEqual(['lang']);
  clock = 999;
  await expect(handle.listModels(apiKey)).resolves.toEqual(['lang']);
  expect(calls).toBe(1);
  clock = 1000;
  await expect(handle.listModels(apiKey)).resolves.toEqual(['lang']);
  expect(calls).toBe(2);
});
