import type { ProviderId } from '@/domain/types';
import { listModels as fetchOpencodeModels, OPENCODE_GO_PROFILE } from './opencode';
import type { Fetch, ProviderProfile } from './types';

/** The provider entries the extension can use, in FR-KEY-01 order. */
export const PROVIDER_REGISTRY: readonly ProviderProfile[] = [OPENCODE_GO_PROFILE];

/** The provider access a caller needs: which exist, and their models. */
export interface ProviderGateway {
  /** The provider entries, in FR-KEY-01 order. */
  list(): readonly ProviderProfile[];
  /** The models of one provider, or [] without a key or adapter (TR-21). */
  listModels(provider: ProviderId): Promise<string[]>;
}

/**
 * Creates the provider gateway over a key reader and a fetch function, so the
 * provider layer stays free of storage (TR-05, TR-19).
 */
export function createProviderGateway({
  readApiKey,
  fetch,
}: {
  readApiKey: (provider: ProviderId) => Promise<string | null>;
  fetch: Fetch;
}): ProviderGateway {
  return {
    list: () => PROVIDER_REGISTRY,
    async listModels(provider) {
      const profile = PROVIDER_REGISTRY.find((entry) => entry.id === provider);
      if (profile === undefined) {
        return [];
      }
      const apiKey = await readApiKey(provider);
      if (apiKey === null) {
        return [];
      }
      return fetchOpencodeModels({ profile, apiKey, fetch });
    },
  };
}
