import type { Provider } from '@/domain/ports';
import type { ProviderId } from '@/domain/types';

/** The fetch function a provider uses; a test injects a fake. */
export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** One provider: its ID and its base URL. */
export interface ProviderProfile {
  id: ProviderId;
  baseUrl: string;
}

/** One provider entry with the factory that creates its adapter. */
export interface ProviderEntry {
  profile: ProviderProfile;
  createProvider(options: { apiKey: string; fetch: Fetch }): Provider;
}
