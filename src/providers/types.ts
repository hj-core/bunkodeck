import type { Provider, ProviderId } from '@/domain/provider';

/** The fetch function a provider uses; a test injects a fake. */
export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** The lifetime of a successful cached model list in milliseconds (TR-63). */
export const MODEL_LIST_CACHE_TTL_MS = 300_000;

/** One provider: its ID and its base URL. */
export interface ProviderProfile {
  readonly id: ProviderId;
  readonly baseUrl: string;
}

/**
 * One provider's runtime handle: the model list it caches and the factory of
 * its per-request adapters. A provider keeps its own list shape behind it.
 */
export interface ProviderHandle {
  /** Lists the models the interface offers, from the cached list (TR-63). */
  listModels(apiKey: string): Promise<string[]>;
  /** Drops the cached list, so the next call fetches again. */
  clearModels(): void;
  /** Creates the adapter for one request, identified for cancel (TR-07). */
  createProvider(options: {
    readonly apiKey: string;
    readonly requestId: string;
    /** Whether the shared model-list cache is still current for this request (TR-63, TR-118). */
    readonly isModelListCurrent?: () => boolean;
  }): Provider;
}

/** One provider entry: its profile and the factory of its handle. */
export interface ProviderEntry {
  readonly profile: ProviderProfile;
  createHandle(options: {
    readonly fetch: Fetch;
    readonly now?: () => number;
    readonly modelListTtlMs: number;
  }): ProviderHandle;
}
