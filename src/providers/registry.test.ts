import { expect, test } from 'vitest';
import { ProviderError } from '@/domain/failure';
import type { ModelChoice, ProviderId, ProviderMessage } from '@/domain/provider';
import { createProviderGateway, type ProviderGateway } from './registry';
import type { Fetch } from './types';

const apiKey = 'sk-placeholder-key';

const model: ModelChoice = { provider: 'opencode-go', model: 'model-1' };

const messages: ProviderMessage[] = [{ role: 'user', content: 'この段落を翻訳してください。' }];

/** Builds a chat-completion response. */
function chatReply(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }),
    { headers: { 'content-type': 'application/json' } },
  );
}

const response = (): Response =>
  new Response(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }));

/** A gateway over a saved key, a fetch and a recorded sleep. */
function gateway(
  fetch: Fetch,
  sleeps: number[] = [],
  key: string | null = apiKey,
): ProviderGateway {
  return createProviderGateway({
    readApiKey: () => Promise.resolve(key),
    fetch,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  });
}

// TR-19, TR-111, TR-113, TR-114: the gateway lists the Go, Zen, Gemini and Vercel entries in support order.
test('TestProviderGatewayList_NoInput_Listed_GoZenGeminiAndVercel', () => {
  const ids = gateway(() => Promise.resolve(response()))
    .list()
    .map((entry) => entry.id);
  expect(ids).toEqual(['opencode-go', 'opencode-zen', 'gemini', 'vercel']);
});

// TR-111, TR-63: the Go entry lists its models from the provider.
test('TestProviderGatewayListModels_GoWithKey_Fetched_Models', async () => {
  const urls: string[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    urls.push(String(input));
    return Promise.resolve(response());
  };
  await expect(gateway(fetch).listModels('opencode-go')).resolves.toEqual(['m1', 'm2']);
  expect(urls).toEqual(['https://opencode.ai/inference/go/v1/models']);
});

/** Builds a Gemini model-list response. */
function geminiModels(): Response {
  return new Response(
    JSON.stringify({
      models: [
        { name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embedding-a', supportedGenerationMethods: ['embedContent'] },
      ],
    }),
  );
}

// TR-113, TR-63: the Gemini entry lists its models from the Gemini API.
test('TestProviderGatewayListModels_GeminiWithKey_Fetched_Models', async () => {
  const urls: string[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    urls.push(String(input));
    return Promise.resolve(geminiModels());
  };
  await expect(gateway(fetch).listModels('gemini')).resolves.toEqual(['gemini-a']);
  expect(urls[0]).toContain('https://generativelanguage.googleapis.com/v1beta/models');
});

// TR-19, TR-63: a provider without a key lists nothing, with no request.
test('TestProviderGatewayListModels_MissingKey_Fetched_Empty', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  await expect(gateway(fetch, [], null).listModels('opencode-go')).resolves.toEqual([]);
  await expect(gateway(fetch, [], null).listModels('gemini')).resolves.toEqual([]);
  await expect(gateway(fetch, [], null).listModels('vercel')).resolves.toEqual([]);
  expect(calls).toBe(0);
});

// TR-63: clearing one provider keeps another provider's cached list.
test('TestProviderGatewayClearModels_OtherProvider_Cleared_Kept', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  const providers = gateway(fetch);
  await providers.listModels('opencode-go');
  providers.clearModels('gemini');
  await providers.listModels('opencode-go');
  expect(calls).toBe(1);
});

// TR-63, TR-118: a key change during the key read does not cache the old key's list.
test('TestProviderGatewayListModels_KeyChangedDuringRead_Fetched_UsesCurrentKey', async () => {
  let currentKey = 'sk-old-1111';
  let resolveFirst: (key: string) => void = () => {};
  let reads = 0;
  const authorizations: string[] = [];
  const fetch = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    authorizations.push(new Headers(init?.headers).get('authorization') ?? '');
    return Promise.resolve(response());
  };
  const providers = createProviderGateway({
    readApiKey: () => {
      reads += 1;
      if (reads === 1) {
        return new Promise<string>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(currentKey);
    },
    fetch,
    sleep: () => Promise.resolve(),
  });
  const pending = providers.listModels('opencode-go');
  currentKey = 'sk-new-2222';
  providers.clearModels('opencode-go');
  resolveFirst('sk-old-1111');
  await expect(pending).resolves.toEqual(['m1', 'm2']);
  expect(reads).toBe(2);
  await expect(providers.listModels('opencode-go')).resolves.toEqual(['m1', 'm2']);
  expect(authorizations).toEqual(['Bearer sk-new-2222']);
});

// FR-KEY-08, TR-37, TR-63, TR-118: a key deletion during the key read returns [] without fetching or caching the old key.
test('TestProviderGatewayListModels_KeyDeletedDuringRead_Read_EmptyWithoutFetch', async () => {
  let currentKey: string | null = 'sk-old-1111';
  let resolveFirst: (key: string | null) => void = () => {};
  let reads = 0;
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  const providers = createProviderGateway({
    readApiKey: () => {
      reads += 1;
      if (reads === 1) {
        return new Promise<string | null>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(currentKey);
    },
    fetch,
    sleep: () => Promise.resolve(),
  });
  const pending = providers.listModels('opencode-go');
  currentKey = null;
  providers.clearModels('opencode-go');
  resolveFirst('sk-old-1111');
  await expect(pending).resolves.toEqual([]);
  expect(calls).toBe(0);
  currentKey = 'sk-new-2222';
  await expect(providers.listModels('opencode-go')).resolves.toEqual(['m1', 'm2']);
  expect(calls).toBe(1);
});

// TR-63, TR-118: a clear during an in-flight list fetch does not leave the old key's list cached.
test('TestProviderGatewayListModels_ClearedDuringFetch_Fetched_UsesNewKey', async () => {
  let currentKey = 'sk-old-1111';
  let started: () => void = () => {};
  const startedPromise = new Promise<void>((resolve) => {
    started = resolve;
  });
  let resolveFetch: (value: Response) => void = () => {};
  const authorizations: string[] = [];
  let calls = 0;
  const fetch = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls += 1;
    authorizations.push(new Headers(init?.headers).get('authorization') ?? '');
    if (calls === 1) {
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
        started();
      });
    }
    return Promise.resolve(response());
  };
  const providers = createProviderGateway({
    readApiKey: () => Promise.resolve(currentKey),
    fetch,
    sleep: () => Promise.resolve(),
  });
  const pending = providers.listModels('opencode-go');
  await startedPromise;
  currentKey = 'sk-new-2222';
  providers.clearModels('opencode-go');
  resolveFetch(response());
  await expect(pending).resolves.toEqual(['m1', 'm2']);
  await expect(providers.listModels('opencode-go')).resolves.toEqual(['m1', 'm2']);
  expect(authorizations).toEqual(['Bearer sk-old-1111', 'Bearer sk-new-2222']);
});

// TR-37, TR-63, TR-118: a deleted key returns [] after the cache is cleared, with no request.
test('TestProviderGatewayListModels_KeyDeleted_Cleared_EmptyWithoutFetch', async () => {
  let key: string | null = apiKey;
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  const providers = createProviderGateway({
    readApiKey: () => Promise.resolve(key),
    fetch,
    sleep: () => Promise.resolve(),
  });
  await expect(providers.listModels('opencode-go')).resolves.toEqual(['m1', 'm2']);
  key = null;
  providers.clearModels('opencode-go');
  await expect(providers.listModels('opencode-go')).resolves.toEqual([]);
  expect(calls).toBe(1);
});

// FR-KEY-03, TR-63, TR-118: a key replacement during retry backoff never repopulates the shared model cache with the old key.
test('TestProviderGatewayTranslate_KeyReplacedDuringRetry_Finished_NeverCachesOldKey', async () => {
  let currentKey = 'sk-old-1111';
  let chatCalls = 0;
  const listAuthorizations: string[] = [];
  let providers: ProviderGateway;
  const sleep = (): Promise<void> => {
    currentKey = 'sk-new-2222';
    providers.clearModels('opencode-go');
    return Promise.resolve();
  };
  const fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const authorization = new Headers(init?.headers).get('authorization') ?? '';
    if (String(input).endsWith('/v1/models')) {
      listAuthorizations.push(authorization);
      const ids = authorization === 'Bearer sk-new-2222' ? [{ id: 'new-model' }] : [{ id: 'm1' }];
      return Promise.resolve(
        new Response(JSON.stringify({ data: ids }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    }
    chatCalls += 1;
    return Promise.resolve(
      chatCalls === 1 ? new Response('', { status: 500 }) : chatReply('{"translations":[]}'),
    );
  };
  providers = createProviderGateway({
    readApiKey: () => Promise.resolve(currentKey),
    fetch,
    sleep,
  });
  await expect(providers.translate({ requestId: 'r1', model, messages })).resolves.toEqual({
    translations: [],
  });
  expect(chatCalls).toBe(2);
  await expect(providers.listModels('opencode-go')).resolves.toEqual(['new-model']);
  expect(listAuthorizations).toEqual([
    'Bearer sk-old-1111',
    'Bearer sk-old-1111',
    'Bearer sk-new-2222',
  ]);
});

// TR-07, TR-19: a batch goes to the provider and returns its translations.
test('TestProviderGatewayTranslate_Batch_Sent_Translations', async () => {
  const fetch = (): Promise<Response> =>
    Promise.resolve(chatReply('{"translations":[{"id":"1:0","text":"訳文"}]}'));
  const reply = await gateway(fetch).translate({ requestId: 'r1', model, messages });
  expect(reply.translations).toEqual([{ id: '1:0', text: '訳文' }]);
});

/** Builds a Gemini reply with the given JSON content. */
function geminiReply(content: string): Response {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: content }] } }] }),
  );
}

// TR-07, TR-113: a Gemini batch goes to the Gemini adapter and returns its translations.
test('TestProviderGatewayTranslate_GeminiBatch_Sent_Translations', async () => {
  const urls: string[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    urls.push(String(input));
    return Promise.resolve(geminiReply('{"translations":[{"id":"1:0","text":"訳文"}]}'));
  };
  const reply = await gateway(fetch).translate({
    requestId: 'r1',
    model: { provider: 'gemini', model: 'gemini-2.5-flash' },
    messages,
  });
  expect(reply.translations).toEqual([{ id: '1:0', text: '訳文' }]);
  expect(urls[0]).toBe(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
  );
});

/** Builds a Gateway language-model reply. */
function gatewayReply(content: string): Response {
  return new Response(
    JSON.stringify({
      content: [{ type: 'text', text: content }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
    }),
    { headers: { 'content-type': 'application/json' } },
  );
}

// TR-07, TR-114: a Vercel batch goes to the Gateway adapter and returns its translations.
test('TestProviderGatewayTranslate_VercelBatch_Sent_Translations', async () => {
  const urls: string[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    urls.push(String(input));
    return Promise.resolve(gatewayReply('{"translations":[{"id":"1:0","text":"訳文"}]}'));
  };
  const reply = await gateway(fetch).translate({
    requestId: 'r1',
    model: { provider: 'vercel', model: 'openai/gpt-test' },
    messages,
  });
  expect(reply.translations).toEqual([{ id: '1:0', text: '訳文' }]);
  expect(urls[0]).toBe('https://ai-gateway.vercel.sh/v4/ai/language-model');
});

// TR-18, TR-20, TR-114: a Vercel Gateway 5xx is retried with backoff, then succeeds.
test('TestProviderGatewayTranslate_VercelServerErrorThenSuccess_Retried_Slept', async () => {
  const responses = [new Response('{}', { status: 500 }), gatewayReply('{"translations":[]}')];
  let calls = 0;
  const fetch = (): Promise<Response> => {
    const reply = responses[Math.min(calls, responses.length - 1)];
    calls += 1;
    return Promise.resolve(reply ?? new Response('{}', { status: 500 }));
  };
  const sleeps: number[] = [];
  await gateway(fetch, sleeps).translate({
    requestId: 'r1',
    model: { provider: 'vercel', model: 'openai/gpt-test' },
    messages,
  });
  expect(calls).toBe(2);
  expect(sleeps).toEqual([1000]);
});

// TR-115, TR-63: the Vercel model list uses the Gateway REST endpoint.
test('TestProviderGatewayListModels_VercelWithKey_Fetched_Models', async () => {
  const urls: string[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    urls.push(String(input));
    return Promise.resolve(
      new Response(JSON.stringify({ data: [{ id: 'openai/gpt-test', type: 'language' }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  await expect(gateway(fetch).listModels('vercel')).resolves.toEqual(['openai/gpt-test']);
  expect(urls).toEqual(['https://ai-gateway.vercel.sh/v1/models']);
});

// TR-18: a retryable error is retried with the backoff, then succeeds.
test('TestProviderGatewayTranslate_ServerErrorThenSuccess_Retried_Slept', async () => {
  const failures = [
    new Response('', { status: 500 }),
    new Response('', { status: 500 }),
    chatReply('{"translations":[]}'),
  ];
  let translations = 0;
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    if (String(input).endsWith('/v1/models')) {
      return Promise.resolve(response());
    }
    const reply = failures[Math.min(translations, failures.length - 1)];
    translations += 1;
    return Promise.resolve(reply ?? new Response('', { status: 500 }));
  };
  const sleeps: number[] = [];
  await gateway(fetch, sleeps).translate({ requestId: 'r1', model, messages });
  expect(sleeps).toEqual([1000, 2000]);
});

// TR-18: three failures end the retries with the provider error.
test('TestProviderGatewayTranslate_ServerErrors_Retried_Throws', async () => {
  const fetch = (): Promise<Response> => Promise.resolve(new Response('', { status: 500 }));
  const sleeps: number[] = [];
  const failure: unknown = await gateway(fetch, sleeps)
    .translate({ requestId: 'r1', model, messages })
    .catch((reason: unknown) => reason);
  expect(failure).toBeInstanceOf(ProviderError);
  expect((failure as ProviderError).code).toBe('provider');
  expect(sleeps).toEqual([1000, 2000]);
});

// TR-83: a cancel aborts the running request.
test('TestProviderGatewayCancel_InFlight_Aborted_Rejected', async () => {
  let started: () => void = () => {};
  const startedPromise = new Promise<void>((resolve) => {
    started = resolve;
  });
  const fetch = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise((_resolve, reject) => {
      started();
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('aborted', 'AbortError'));
      });
    });
  const providers = gateway(fetch);
  const pending = providers.translate({ requestId: 'r1', model, messages });
  await startedPromise;
  providers.cancel('r1');
  await expect(pending).rejects.toBeInstanceOf(DOMException);
});

// TR-83: a cancel during the key read still aborts the request.
test('TestProviderGatewayCancel_DuringKeyRead_Aborted_Rejected', async () => {
  let resolveKey: (key: string) => void = () => {};
  const keyPromise = new Promise<string>((resolve) => {
    resolveKey = resolve;
  });
  const fetch = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise((_resolve, reject) => {
      const abort = () => reject(new DOMException('aborted', 'AbortError'));
      if (init?.signal?.aborted === true) {
        abort();
      } else {
        init?.signal?.addEventListener('abort', abort);
      }
    });
  const providers = createProviderGateway({
    readApiKey: () => keyPromise,
    fetch,
    sleep: () => Promise.resolve(),
  });
  const pending = providers.translate({ requestId: 'r1', model, messages });
  providers.cancel('r1');
  resolveKey(apiKey);
  await expect(pending).rejects.toBeInstanceOf(DOMException);
});

// TR-83: a cancel aborts only its own request, not a concurrent one.
test('TestProviderGatewayCancel_OneOfTwo_Aborted_OtherCompletes', async () => {
  const pending: Array<{ resolve: (response: Response) => void }> = [];
  let bothStarted: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    bothStarted = resolve;
  });
  const fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (String(input).endsWith('/v1/models')) {
      return Promise.resolve(response());
    }
    return new Promise((resolve, reject) => {
      pending.push({ resolve });
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('aborted', 'AbortError'));
      });
      if (pending.length === 2) {
        bothStarted();
      }
    });
  };
  const providers = gateway(fetch);
  const first = providers.translate({ requestId: 'a', model, messages });
  const second = providers.translate({ requestId: 'b', model, messages });
  await started;
  providers.cancel('a');
  await expect(first).rejects.toBeInstanceOf(DOMException);
  pending[1]?.resolve(chatReply('{"translations":[]}'));
  await expect(second).resolves.toEqual({ translations: [] });
});

// FR-KEY-04, FR-KEY-11, TR-24: no saved key rejects as an invalid key without a request.
test('TestProviderGatewayTranslate_NoKey_Rejected_InvalidKey', async () => {
  let calls = 0;
  const providers = gateway(
    () => {
      calls += 1;
      return Promise.resolve(chatReply('{"translations":[]}'));
    },
    [],
    null,
  );
  await expect(providers.translate({ requestId: 'r1', model, messages })).rejects.toMatchObject({
    code: 'invalid-key',
  });
  expect(calls).toBe(0);
});

// TR-19: an unregistered provider is rejected before any request. The cast stands for a
// provider added to the domain list before its adapter.
test('TestProviderGatewayTranslate_UnregisteredProvider_Rejected_Provider', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(chatReply('{"translations":[]}'));
  };
  await expect(
    gateway(fetch).translate({
      requestId: 'r1',
      model: { provider: 'unknown' as ProviderId, model: 'm1' },
      messages,
    }),
  ).rejects.toMatchObject({ code: 'provider' });
  expect(calls).toBe(0);
});

// FR-KEY-01, FR-KEY-06, FR-KEY-16, TR-19, TR-22, TR-24, TR-111: Go and Zen use the shared opencode key, and Gemini and Vercel use their own.
test('TestProviderGatewayListModels_Providers_Read_KeysByKeyID', async () => {
  const keys = new Map<string, string>();
  const fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.includes('generativelanguage.googleapis.com')) {
      keys.set('gemini', new Headers(init?.headers).get('x-goog-api-key') ?? '');
      return Promise.resolve(geminiModels());
    }
    if (url.includes('ai-gateway.vercel.sh')) {
      keys.set('vercel', new Headers(init?.headers).get('authorization') ?? '');
      return Promise.resolve(
        new Response(JSON.stringify({ data: [{ id: 'openai/gpt-test', type: 'language' }] }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    }
    const provider = url.includes('/inference/go/') ? 'opencode-go' : 'opencode-zen';
    keys.set(provider, new Headers(init?.headers).get('authorization') ?? '');
    return Promise.resolve(response());
  };
  const providers = createProviderGateway({
    readApiKey: (keyId) => Promise.resolve(`key-${keyId}`),
    fetch,
    sleep: () => Promise.resolve(),
  });
  await providers.listModels('opencode-go');
  await providers.listModels('opencode-zen');
  await providers.listModels('gemini');
  await providers.listModels('vercel');
  expect(keys.get('opencode-go')).toBe('Bearer key-opencode');
  expect(keys.get('opencode-zen')).toBe('Bearer key-opencode');
  expect(keys.get('gemini')).toBe('key-gemini');
  expect(keys.get('vercel')).toBe('Bearer key-vercel');
});

// FR-KEY-01, FR-KEY-06, FR-KEY-16, TR-19, TR-22, TR-24, TR-111: Go and Zen translation requests use the shared opencode key.
test('TestProviderGatewayTranslate_SharedKey_Sent_ReadsKeyID', async () => {
  const authorizations: string[] = [];
  const providers = createProviderGateway({
    readApiKey: (keyId) => Promise.resolve(`key-${keyId}`),
    fetch: (input, init) => {
      if (String(input).endsWith('/v1/models')) {
        return Promise.resolve(response());
      }
      authorizations.push(new Headers(init?.headers).get('authorization') ?? '');
      return Promise.resolve(chatReply('{"translations":[]}'));
    },
    sleep: () => Promise.resolve(),
  });
  await providers.translate({ requestId: 'r1', model, messages });
  await providers.translate({
    requestId: 'r2',
    model: { provider: 'opencode-zen', model: 'm1' },
    messages,
  });
  expect(authorizations).toHaveLength(2);
  for (const authorization of authorizations) {
    expect(authorization).toBe('Bearer key-opencode');
  }
});

// FR-KEY-07, TR-63, TR-117: an expired model list is refetched after 300000 ms, and a refresh clears only that provider.
test('TestProviderGatewayListModels_TTLExpiredAndRefresh_Listed_Refetched', async () => {
  let clock = 0;
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  const providers = createProviderGateway({
    readApiKey: () => Promise.resolve(apiKey),
    fetch,
    sleep: () => Promise.resolve(),
    now: () => clock,
  });
  await providers.listModels('opencode-go');
  await providers.listModels('opencode-zen');
  expect(calls).toBe(2);
  clock = 299_999;
  await providers.listModels('opencode-go');
  expect(calls).toBe(2);
  clock = 300_000;
  await providers.listModels('opencode-go');
  expect(calls).toBe(3);
  await providers.listModels('opencode-zen');
  expect(calls).toBe(4);
  await providers.listModels('opencode-go', { refresh: true });
  expect(calls).toBe(5);
  await providers.listModels('opencode-go');
  expect(calls).toBe(5);
});
