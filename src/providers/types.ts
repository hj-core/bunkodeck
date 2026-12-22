import type { Provider, ProviderId } from '@/domain/provider';

/** The fetch function a provider uses; a test injects a fake. */
export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** One provider: its ID and its base URL. */
export interface ProviderProfile {
  id: ProviderId;
  baseUrl: string;
}

/**
 * One provider's runtime handle: the model list it caches and the factory of
 * its per-request adapters. A provider keeps its own list shape behind it.
 */
export interface ProviderHandle {
  /** Lists the models the interface offers, from the cached list (TR-21). */
  listModels(apiKey: string): Promise<string[]>;
  /** Drops the cached list, so the next call fetches again. */
  clearModels(): void;
  /** Creates the adapter for one request, identified for cancel (TR-07). */
  createProvider(options: { apiKey: string; requestId: string }): Provider;
}

/** One provider entry: its profile and the factory of its handle. */
export interface ProviderEntry {
  profile: ProviderProfile;
  createHandle(options: { fetch: Fetch }): ProviderHandle;
}
