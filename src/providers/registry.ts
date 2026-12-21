import type { ModelChoice, ProviderId, ProviderMessage, ProviderReply } from '@/domain/provider';
import { TranslationError } from '@/domain/translation';
import { withRetry } from '@/pipeline/retry';
import { GEMINI_ENTRY } from './gemini';
import { OPENCODE_GO_ENTRY, OPENCODE_ZEN_ENTRY } from './opencode';
import type { Fetch, ProviderEntry, ProviderProfile } from './types';

/** The implemented provider entries, in FR-KEY-01 order. */
export const PROVIDER_ENTRIES: readonly ProviderEntry[] = [
  OPENCODE_GO_ENTRY,
  OPENCODE_ZEN_ENTRY,
  GEMINI_ENTRY,
];

/** One batch to translate through a provider. */
export interface TranslateProviderInput {
  requestId: string;
  model: ModelChoice;
  messages: ProviderMessage[];
}

/** The provider access a caller needs: which exist, their models, and a batch. */
export interface ProviderGateway {
  /** The provider profiles, in FR-KEY-01 order. */
  list(): readonly ProviderProfile[];
  /** The models of one provider, or [] without a key or adapter (TR-21). */
  listModels(provider: ProviderId): Promise<string[]>;
  /** Drops one provider's cached model list, so the next call fetches again. */
  clearModels(provider: ProviderId): void;
  /** Translates one conversation, retried and abortable by request ID (TR-07, TR-18). A cancelled request rejects with the abort reason. */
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

/** What the provider gateway needs: a key reader, a fetch function and a sleep. */
export interface ProviderGatewayOptions {
  readApiKey: (provider: ProviderId) => Promise<string | null>;
  fetch: Fetch;
  sleep: (ms: number) => Promise<void>;
}

/**
 * Creates the provider gateway over a key reader, a fetch function and a
 * sleep, so the provider layer stays free of storage (TR-05, TR-19).
 */
export function createProviderGateway({
  readApiKey,
  fetch,
  sleep,
}: ProviderGatewayOptions): ProviderGateway {
  const controllers = new Map<string, AbortController>();
  const modelLists = new Map<ProviderId, Promise<string[]>>();

  /** The cached model list of one provider, fetched once until it is cleared (TR-21). */
  function cachedModelList(provider: ProviderId): Promise<string[]> {
    const cached = modelLists.get(provider);
    if (cached !== undefined) {
      return cached;
    }
    const entry = entryForProvider(provider);
    if (entry === undefined) {
      return Promise.resolve([]);
    }
    const request = (async () => {
      const apiKey = await readApiKey(provider);
      if (apiKey === null) {
        return [];
      }
      return entry.createProvider({ apiKey, fetch }).listModels();
    })();
    modelLists.set(provider, request);
    request.catch(() => {
      if (modelLists.get(provider) === request) {
        modelLists.delete(provider);
      }
    });
    return request;
  }

  /** Translates one conversation through its entry, retried and abortable (TR-07, TR-18). */
  async function translateThrough(
    entry: ProviderEntry,
    model: ModelChoice,
    messages: ProviderMessage[],
    signal: AbortSignal,
  ): Promise<ProviderReply> {
    const apiKey = await readApiKey(model.provider);
    if (apiKey === null) {
      throw new TranslationError('invalid-key', 'no API key saved');
    }
    const provider = entry.createProvider({ apiKey, fetch });
    return withRetry(
      (attemptSignal) =>
        provider.translate({ model: model.model, messages, signal: attemptSignal }),
      { sleep, signal },
    );
  }

  return {
    list: () => PROVIDER_ENTRIES.map((entry) => entry.profile),
    listModels: cachedModelList,
    clearModels(provider) {
      modelLists.delete(provider);
    },
    async translate({ requestId, model, messages }) {
      return withController(controllers, requestId, async (signal) => {
        const entry = entryForProvider(model.provider);
        if (entry === undefined) {
          throw new TranslationError('provider', 'provider not available');
        }
        return translateThrough(entry, model, messages, signal);
      });
    },
    cancel(requestId) {
      controllers.get(requestId)?.abort();
    },
  };
}
