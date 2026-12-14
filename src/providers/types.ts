import type { ProviderId } from '@/domain/types';

/** The fetch function a provider uses; a test injects a fake. */
export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** One provider entry: its ID and its base URL. */
export interface ProviderProfile {
  id: ProviderId;
  baseUrl: string;
}
