import { expect, test } from 'vitest';
import { createProviderGateway } from './registry';

const response = (): Response =>
  new Response(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }));

// TR-19: the gateway lists the Go entry.
test('TestProviderGatewayList_NoInput_Listed_GoOnly', () => {
  const gateway = createProviderGateway({
    readApiKey: () => Promise.resolve(null),
    fetch: () => Promise.resolve(response()),
  });
  expect(gateway.list().map((entry) => entry.id)).toEqual(['opencode-go']);
});

// TR-19, TR-21: the Go entry lists its models from the provider.
test('TestProviderGatewayListModels_GoWithKey_Fetched_Models', async () => {
  const urls: string[] = [];
  const fetch = (input: RequestInfo | URL): Promise<Response> => {
    urls.push(String(input));
    return Promise.resolve(response());
  };
  const gateway = createProviderGateway({ readApiKey: () => Promise.resolve('k'), fetch });
  await expect(gateway.listModels('opencode-go')).resolves.toEqual(['m1', 'm2']);
  expect(urls).toEqual(['https://opencode.ai/zen/go/v1/models']);
});

// TR-19, TR-21: a provider without an adapter or a key lists nothing, with no request.
test('TestProviderGatewayListModels_MissingKeyOrAdapter_Fetched_Empty', async () => {
  let calls = 0;
  const fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(response());
  };
  const noKey = createProviderGateway({ readApiKey: () => Promise.resolve(null), fetch });
  await expect(noKey.listModels('opencode-go')).resolves.toEqual([]);
  const noAdapter = createProviderGateway({ readApiKey: () => Promise.resolve('k'), fetch });
  await expect(noAdapter.listModels('openai')).resolves.toEqual([]);
  expect(calls).toBe(0);
});
