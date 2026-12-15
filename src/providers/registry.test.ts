import { expect, test } from 'vitest';
import { TranslationError } from '@/domain/errors';
import type { ProviderMessage } from '@/domain/ports';
import type { ModelChoice } from '@/domain/types';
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

// TR-19: the gateway lists the Go entry.
test('TestProviderGatewayList_NoInput_Listed_GoOnly', () => {
  expect(
    gateway(() => Promise.resolve(response()))
      .list()
      .map((entry) => entry.id),
  ).toEqual(['opencode-go']);
});

// TR-19, TR-21: the Go entry lists its models from the provider.
test('TestProviderGatewayListModels_GoWithKey_Fetched_Models', async () => {
  const urls: string[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    urls.push(String(input));
    return Promise.resolve(response());
  };
  await expect(gateway(fetch).listModels('opencode-go')).resolves.toEqual(['m1', 'm2']);
  expect(urls).toEqual(['https://opencode.ai/zen/go/v1/models']);
});

// TR-19, TR-21: a provider without an adapter or a key lists nothing, with no request.
test('TestProviderGatewayListModels_MissingKeyOrAdapter_Fetched_Empty', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  await expect(gateway(fetch, [], null).listModels('opencode-go')).resolves.toEqual([]);
  await expect(gateway(fetch).listModels('openai')).resolves.toEqual([]);
  expect(calls).toBe(0);
});

// TR-07, TR-19: a batch goes to the provider and returns its translations.
test('TestProviderGatewayTranslate_Batch_Sent_Translations', async () => {
  const fetch = (): Promise<Response> =>
    Promise.resolve(chatReply('{"translations":[{"id":"1:0","text":"訳文"}]}'));
  const reply = await gateway(fetch).translate({ requestId: 'r1', model, messages });
  expect(reply.translations).toEqual([{ id: '1:0', text: '訳文' }]);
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

// TR-19: an unregistered provider is rejected before any request.
test('TestProviderGatewayTranslate_UnregisteredProvider_Rejected_Provider', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(chatReply('{"translations":[]}'));
  };
  await expect(
    gateway(fetch).translate({
      requestId: 'r1',
      model: { provider: 'openai', model: 'm1' },
      messages,
    }),
  ).rejects.toMatchObject({ code: 'provider' });
  expect(calls).toBe(0);
});
