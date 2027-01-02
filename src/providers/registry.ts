import { ProviderError } from '@/domain/failure';
import {
  type KeyId,
  keyIdOf,
  type ModelChoice,
  type ProviderId,
  type ProviderMessage,
  type ProviderReply,
} from '@/domain/provider';
import { GEMINI_ENTRY } from './gemini';
import { OPENCODE_GO_ENTRY, OPENCODE_ZEN_ENTRY } from './opencode';
import { withRetry } from './retry';
import {
  type Fetch,
  MODEL_LIST_CACHE_TTL_MS,
  type ProviderEntry,
  type ProviderHandle,
  type ProviderProfile,
} from './types';
import { VERCEL_ENTRY } from './vercel';

/** The implemented provider entries. */
export const PROVIDER_ENTRIES: readonly ProviderEntry[] = [
  OPENCODE_GO_ENTRY,
  OPENCODE_ZEN_ENTRY,
  GEMINI_ENTRY,
  VERCEL_ENTRY,
];

/** One batch to translate through a provider. */
export interface TranslateProviderInput {
  requestId: string;
  model: ModelChoice;
  messages: ProviderMessage[];
}

/** The options of one model-list request (TR-63). */
export interface ListModelsOptions {
  /** Clear this provider's cached list before fetching. */
  readonly refresh?: boolean;
}

/** The provider access a caller needs: which exist, their models, and a batch. */
export interface ProviderGateway {
  /** The provider profiles. */
  list(): readonly ProviderProfile[];
  /** The models of one provider, or [] without a key or adapter (TR-63). */
  listModels(provider: ProviderId, options?: ListModelsOptions): Promise<string[]>;
  /** Drops one provider's cached model list, so the next call fetches again. */
  clearModels(provider: ProviderId): void;
  /** Translates one conversation, retried and abortable by request ID (TR-07, TR-18, TR-83). A cancelled request rejects with the abort reason. */
  translate(input: TranslateProviderInput): Promise<ProviderReply>;
  /** Aborts the request with this ID, if it is still running. */
  cancel(requestId: string): void;
}

/** Finds the entry of one provider. */
function entryForProvider(provider: ProviderId): ProviderEntry | undefined {
  return PROVIDER_ENTRIES.find((entry) => entry.profile.id === provider);
}

/** Runs one request under its abort controller, registered for cancel. */
async function withController<T>(
  controllers: Map<string, AbortController>,
  requestId: string,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  controllers.set(requestId, controller);
  try {
    return await run(controller.signal);
  } finally {
    controllers.delete(requestId);
  }
}

/** What the provider gateway needs: a key reader by key ID, a fetch function, a sleep and a clock. */
export interface ProviderGatewayOptions {
  readApiKey: (keyId: KeyId) => Promise<string | null>;
  fetch: Fetch;
  sleep: (ms: number) => Promise<void>;
  /** The clock for model-list cache expiry; Date.now by default. */
  now?: () => number;
}

/**
 * Creates the provider gateway over a key reader, a fetch function and a
 * sleep, so the provider layer stays free of storage (TR-05, TR-19).
 */
export function createProviderGateway({
  readApiKey,
  fetch,
  sleep,
  now,
}: ProviderGatewayOptions): ProviderGateway {
  const controllers = new Map<string, AbortController>();
  const handles = new Map<ProviderId, ProviderHandle>();
  const modelListGenerations = new Map<ProviderId, number>();

  /** The current model-list clearing generation of one provider. */
  function generationOf(provider: ProviderId): number {
    return modelListGenerations.get(provider) ?? 0;
  }

  /** Clears one provider's model-list cache and invalidates its pending loads. */
  function clearProviderModels(provider: ProviderId): void {
    modelListGenerations.set(provider, generationOf(provider) + 1);
    handles.get(provider)?.clearModels();
  }

  /** The cached handle of one provider, which owns its model list. */
  function handleForProvider(provider: ProviderId): ProviderHandle | undefined {
    const entry = entryForProvider(provider);
    if (entry === undefined) {
      return undefined;
    }
    const cached = handles.get(provider);
    if (cached !== undefined) {
      return cached;
    }
    const handle = entry.createHandle({
      fetch,
      now,
      modelListTtlMs: MODEL_LIST_CACHE_TTL_MS,
    });
    handles.set(provider, handle);
    return handle;
  }

  return {
    list: () => PROVIDER_ENTRIES.map((entry) => entry.profile),
    async listModels(provider, options) {
      const handle = handleForProvider(provider);
      if (handle === undefined) {
        return [];
      }
      if (options?.refresh === true) {
        clearProviderModels(provider);
      }
      const keyId = keyIdOf(provider);
      for (;;) {
        const generation = generationOf(provider);
        const apiKey = await readApiKey(keyId);
        if (generation !== generationOf(provider)) {
          continue;
        }
        return apiKey === null ? [] : handle.listModels(apiKey);
      }
    },
    clearModels(provider) {
      clearProviderModels(provider);
    },
    async translate({ requestId, model, messages }) {
      return withController(controllers, requestId, async (signal) => {
        const handle = handleForProvider(model.provider);
        if (handle === undefined) {
          throw new ProviderError('provider', 'provider not available');
        }
        const keyId = keyIdOf(model.provider);
        const generation = generationOf(model.provider);
        const apiKey = await readApiKey(keyId);
        if (apiKey === null) {
          throw new ProviderError('invalid-key', 'no API key saved');
        }
        const provider = handle.createProvider({
          apiKey,
          requestId,
          isModelListCurrent: () => generation === generationOf(model.provider),
        });
        return withRetry(
          (attemptSignal) =>
            provider.translate({ model: model.model, messages, signal: attemptSignal }),
          { sleep, signal },
        );
      });
    },
    cancel(requestId) {
      controllers.get(requestId)?.abort();
    },
  };
}
