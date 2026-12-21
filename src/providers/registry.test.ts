import { expect, test } from 'vitest';
import type { ModelChoice, ProviderId, ProviderMessage } from '@/domain/provider';
import { TranslationError } from '@/domain/translation';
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

/** Lets pending promise work run. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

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

// TR-19: the gateway lists the Go, Zen and Gemini entries in order.
test('TestProviderGatewayList_NoInput_Listed_GoZenAndGemini', () => {
  expect(
    gateway(() => Promise.resolve(response()))
      .list()
      .map((entry) => entry.id),
  ).toEqual(['opencode-go', 'opencode-zen', 'gemini']);
});

// TR-19, TR-21: the Go entry lists its models from the provider.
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

// TR-19, TR-21: the Gemini entry lists its models from the Gemini API.
test('TestProviderGatewayListModels_GeminiWithKey_Fetched_Models', async () => {
  const urls: string[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    urls.push(String(input));
    return Promise.resolve(geminiModels());
  };
  await expect(gateway(fetch).listModels('gemini')).resolves.toEqual(['gemini-a']);
  expect(urls[0]).toContain('https://generativelanguage.googleapis.com/v1beta/models');
});

// TR-19, TR-21: a provider without a key lists nothing, with no request.
test('TestProviderGatewayListModels_MissingKey_Fetched_Empty', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  await expect(gateway(fetch, [], null).listModels('opencode-go')).resolves.toEqual([]);
  await expect(gateway(fetch, [], null).listModels('gemini')).resolves.toEqual([]);
  expect(calls).toBe(0);
});

// TR-21: a model list is fetched once and cached until it is cleared.
test('TestProviderGatewayListModels_Cached_Cleared_Refetched', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  const providers = gateway(fetch);
  await providers.listModels('opencode-go');
  await providers.listModels('opencode-go');
  expect(calls).toBe(1);
  providers.clearModels('opencode-go');
  await providers.listModels('opencode-go');
  expect(calls).toBe(2);
});

// TR-21: clearing one provider keeps another provider's cached list.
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

// TR-21: a deleted key returns [] after the cache is cleared, with no request.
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

// TR-21: a cleared in-flight fetch does not repopulate the cache.
test('TestProviderGatewayListModels_ClearedInFlight_Resolved_Refetched', async () => {
  const pending: Array<(value: Response) => void> = [];
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return new Promise((resolve) => pending.push(resolve));
  };
  const providers = gateway(fetch);
  const first = providers.listModels('opencode-go');
  await flush();
  expect(pending).toHaveLength(1);
  providers.clearModels('opencode-go');
  pending[0]?.(response());
  await expect(first).resolves.toEqual(['m1', 'm2']);
  const second = providers.listModels('opencode-go');
  await flush();
  expect(pending).toHaveLength(2);
  pending[1]?.(response());
  await expect(second).resolves.toEqual(['m1', 'm2']);
  expect(calls).toBe(2);
});

// TR-21: concurrent calls share one fetch.
test('TestProviderGatewayListModels_Concurrent_Shared_OneFetch', async () => {
  const pending: Array<(value: Response) => void> = [];
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return new Promise((resolve) => pending.push(resolve));
  };
  const providers = gateway(fetch);
  const first = providers.listModels('opencode-go');
  const second = providers.listModels('opencode-go');
  await flush();
  expect(pending).toHaveLength(1);
  pending[0]?.(response());
  await expect(first).resolves.toEqual(['m1', 'm2']);
  await expect(second).resolves.toEqual(['m1', 'm2']);
  expect(calls).toBe(1);
});

// TR-21: a rejected fetch from before a clear does not remove the newer entry.
test('TestProviderGatewayListModels_ClearedThenRejected_Newer_Kept', async () => {
  const pending: Array<{ resolve: (value: Response) => void; reject: (reason: Error) => void }> =
    [];
  const fetch = (): Promise<Response> =>
    new Promise((resolve, reject) => pending.push({ resolve, reject }));
  const providers = gateway(fetch);
  const first = providers.listModels('opencode-go');
  await flush();
  providers.clearModels('opencode-go');
  const second = providers.listModels('opencode-go');
  await flush();
  expect(pending).toHaveLength(2);
  pending[0]?.reject(new Error('network'));
  await expect(first).rejects.toBeInstanceOf(Error);
  pending[1]?.resolve(response());
  await expect(second).resolves.toEqual(['m1', 'm2']);
  expect(providers.listModels('opencode-go')).toBe(second);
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

// TR-07, TR-19: a Gemini batch goes to the Gemini adapter and returns its translations.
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

// TR-18: a retryable error is retried with the backoff, then succeeds.
test('TestProviderGatewayTranslate_ServerErrorThenSuccess_Retried_Slept', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(
      calls < 3 ? new Response('', { status: 500 }) : chatReply('{"translations":[]}'),
    );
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
  expect(failure).toBeInstanceOf(TranslationError);
  expect((failure as TranslationError).code).toBe('provider');
  expect(sleeps).toEqual([1000, 2000]);
});

// TR-07: a cancel aborts the running request.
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

// TR-07: a cancel during the key read still aborts the request.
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

// TR-24: no saved key is rejected as an invalid key.
test('TestProviderGatewayTranslate_NoKey_Rejected_InvalidKey', async () => {
  const providers = gateway(() => Promise.resolve(chatReply('{"translations":[]}')), [], null);
  await expect(providers.translate({ requestId: 'r1', model, messages })).rejects.toMatchObject({
    code: 'invalid-key',
  });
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
