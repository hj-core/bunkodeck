import { expect, test } from 'vitest';
import type { Provider, ProviderMessage, ProviderRequest } from '@/domain/provider';
import { TranslationError, type TranslationErrorCode } from '@/domain/translation';
import { createOpenCodeProvider, OPENCODE_GO_PROFILE, OPENCODE_ZEN_PROFILE } from './opencode';
import type { Fetch } from './types';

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

/** Creates a Go provider with the given fetch. */
function goProvider(fetch: Fetch): Provider {
  return createOpenCodeProvider({ profile: OPENCODE_GO_PROFILE, apiKey, fetch });
}

/** Creates a Zen provider with the given fetch. */
function zenProvider(fetch: Fetch): Provider {
  return createOpenCodeProvider({ profile: OPENCODE_ZEN_PROFILE, apiKey, fetch });
}

// TR-19: the OpenCode Go profile has its own provider ID and base URL.
test('TestOpenCodeGoProfile_Entry_Read_HasIDAndBaseURL', () => {
  expect(OPENCODE_GO_PROFILE).toEqual({
    id: 'opencode-go',
    baseUrl: 'https://opencode.ai/inference/go',
  });
});

// TR-19: the OpenCode Zen profile has its own provider ID and base URL.
test('TestOpenCodeZenProfile_Entry_Read_HasIDAndBaseURL', () => {
  expect(OPENCODE_ZEN_PROFILE).toEqual({
    id: 'opencode-zen',
    baseUrl: 'https://opencode.ai/inference',
  });
});

// TR-19: the request goes to the profile's base URL with the key, the model and the prompt.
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
  expect(JSON.parse(call.init?.body as string)).toEqual({
    model: 'model-1',
    messages: request.messages,
    response_format: { type: 'json_object' },
  });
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

// TR-07: the request carries its abort signal to fetch.
test('TestCreateOpenCodeProvider_Signal_Sent_ReachesFetch', async () => {
  const { fetch, calls } = recordingFetch(chatReply('{"translations":[]}'));
  const signal = new AbortController().signal;
  await goProvider(fetch).translate({ ...request, signal });
  expect(calls[0]?.init?.signal).toBe(signal);
});

// TR-19: the adapter uses the profile it is given, not a fixed URL.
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

const statusCases: Array<[string, number, TranslationErrorCode]> = [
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
      name: 'TranslationError',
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
  ['NonJson', chatReply('not json')],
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
    expect((error as TranslationError).retryAfterMs).toBe(expected);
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
  const delay = (error as TranslationError).retryAfterMs;
  expect(delay).toBeDefined();
  expect(delay).toBeGreaterThan(0);
  expect(delay).toBeLessThanOrEqual(5000);
});

// TR-07, TR-18: a timeout abort maps to timeout without leaking the key or the prompt.
test('TestCreateOpenCodeProvider_TimeoutAbort_Rejected_AsTimeout', async () => {
  const controller = new AbortController();
  controller.abort(new DOMException('timed out', 'TimeoutError'));
  const fetch: Fetch = () => Promise.reject(controller.signal.reason);
  const error: unknown = await goProvider(fetch)
    .translate({ ...request, signal: controller.signal })
    .catch((reason: unknown) => reason);
  expect(error).toMatchObject({ code: 'timeout' });
  const message = (error as TranslationError).message;
  expect(message).not.toContain(apiKey);
  expect(message).not.toContain(prompt);
});

// TR-07, TR-18: a user cancel is rethrown unchanged and is not a translation error.
test('TestCreateOpenCodeProvider_CancelAbort_Rejected_Rethrown', async () => {
  const controller = new AbortController();
  controller.abort();
  const fetch: Fetch = () => Promise.reject(controller.signal.reason);
  const error: unknown = await goProvider(fetch)
    .translate({ ...request, signal: controller.signal })
    .catch((reason: unknown) => reason);
  expect(error).not.toBeInstanceOf(TranslationError);
  expect(error).toMatchObject({ name: 'AbortError' });
});

// NFR-PRIV-02, TR-35: a failure message carries the status, neither the key nor the prompt.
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
    expect(error).toBeInstanceOf(TranslationError);
    const message = (error as TranslationError).message;
    expect(message).toContain(String(status));
    expect(message).not.toContain(apiKey);
    expect(message).not.toContain(prompt);
  },
);

// TR-21: the model list goes to the profile with the key and returns the IDs.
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

// TR-21: the Zen model list goes to its own base.
test('TestCreateOpenCodeProviderListModels_ZenProfile_Fetched_UsesZenURL', async () => {
  const { fetch, calls } = recordingFetch(jsonResponse({ data: [{ id: 'model-1' }] }));
  await expect(zenProvider(fetch).listModels()).resolves.toEqual(['model-1']);
  expect(calls[0]?.url).toBe('https://opencode.ai/inference/v1/models');
});

// TR-21: a failed model list maps its status.
test.each(statusCases)(
  'TestCreateOpenCodeProviderListModels_%s_Rejected_MapsCode',
  async (_case, status, code) => {
    const fetch: Fetch = () => Promise.resolve(jsonResponse({ error: { message: 'x' } }, status));
    const models = goProvider(fetch).listModels();
    await expect(models).rejects.toMatchObject({ code });
  },
);

// TR-21: a malformed model list is a provider error.
test('TestCreateOpenCodeProviderListModels_MalformedBody_Rejected_AsProvider', async () => {
  const fetch: Fetch = () => Promise.resolve(jsonResponse({ data: [{ name: 'x' }] }));
  const models = goProvider(fetch).listModels();
  await expect(models).rejects.toMatchObject({ code: 'provider' });
});
