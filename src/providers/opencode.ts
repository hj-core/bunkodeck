import { createOpenCode, type OpenCodeProvider } from '@opencode/ai-sdk-provider';
import { generateText } from 'ai';
import { z } from 'zod';
import type { Provider, ProviderReply, ProviderRequest } from '@/domain/provider';
import { TranslationError } from '@/domain/translation';
import { createCachedPromise } from './cached-promise';
import { toTranslationError } from './errors';
import {
  newMalformedReplyError,
  readJsonBody,
  readRetryAfterMs,
  sendRequest,
  throwForStatus,
} from './http';
import { parseReplyContent } from './reply';
import type { Fetch, ProviderEntry, ProviderHandle, ProviderProfile } from './types';

/** The OpenCode Go provider profile. */
export const OPENCODE_GO_PROFILE: ProviderProfile = {
  id: 'opencode-go',
  baseUrl: 'https://opencode.ai/inference/go',
};

/** The OpenCode Zen provider profile. */
export const OPENCODE_ZEN_PROFILE: ProviderProfile = {
  id: 'opencode-zen',
  baseUrl: 'https://opencode.ai/inference',
};

/**
 * The API families the inference API serves for text models, in precedence
 * order. A model is served by one of them; the list names it per model.
 */
const API_FAMILIES = ['chat-completions', 'responses', 'messages', 'generate-content'] as const;

/** One text-generation API family of the inference API. */
export type ApiFamily = (typeof API_FAMILIES)[number];

/** One model of the inference list, with the API family its requests use. */
export interface ListedModel {
  id: string;
  /** Null when the list names no text family, so the adapter falls back to chat. */
  family: ApiFamily | null;
}

/** The model list body: the OpenAI list shape, with each model's API metadata. */
interface ModelListResponse {
  data: Array<{ id: string; api?: unknown }>;
}

const ModelListResponseSchema: z.ZodType<ModelListResponse> = z.object({
  data: z.array(z.object({ id: z.string().min(1), api: z.unknown().optional() })),
});

/** The text API family named by one list item's `api` object, or null (TR-19). */
function familyOfApi(api: unknown): ApiFamily | null {
  if (typeof api !== 'object' || api === null) {
    return null;
  }
  const families = api as Record<string, unknown>;
  return API_FAMILIES.find((family) => families[family] !== undefined) ?? null;
}

/** Fetches the models of one profile with their API family (TR-21). */
async function fetchModels({
  profile,
  apiKey,
  fetch,
}: {
  profile: ProviderProfile;
  apiKey: string;
  fetch: Fetch;
}): Promise<ListedModel[]> {
  const response = await sendRequest(fetch, `${profile.baseUrl}/v1/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) {
    throwForStatus(response.status, readRetryAfterMs(response));
  }
  const body = ModelListResponseSchema.safeParse(await readJsonBody(response));
  if (!body.success) {
    throw newMalformedReplyError();
  }
  return body.data.data.map((model) => ({ id: model.id, family: familyOfApi(model.api) }));
}

/** The options of an OpenCode provider. */
export interface OpenCodeProviderOptions {
  profile: ProviderProfile;
  apiKey: string;
  fetch: Fetch;
  /** Resolves the family of one model from the cached list (TR-19). */
  resolveFamily?: (model: string, signal?: AbortSignal) => Promise<ApiFamily | null>;
  /** The conversation ID, which Go requires per request. */
  sessionId?: string;
}

/** The AI SDK model of one API family (TR-19). */
function familyModel(provider: OpenCodeProvider, family: ApiFamily, model: string) {
  switch (family) {
    case 'chat-completions':
      return provider.chat(model);
    case 'responses':
      return provider.responses(model);
    case 'messages':
      return provider.messages(model);
    case 'generate-content':
      return provider.google(model);
  }
}

/** Sends the conversation to one family model, mapping an SDK failure to our error (TR-20). */
async function generateReply(
  model: ReturnType<typeof familyModel>,
  request: ProviderRequest,
  providerOptions: { opencode: { sessionId: string } } | undefined,
) {
  try {
    return await generateText({
      model,
      messages: request.messages,
      maxRetries: 0,
      abortSignal: request.signal,
      providerOptions,
    });
  } catch (error) {
    throw toTranslationError(error, request.signal);
  }
}

/** The Go session option: one conversation per request, a follow-up sharing its batch. */
function sessionOptions(
  profile: ProviderProfile,
  requestId: string | undefined,
): { opencode: { sessionId: string } } | undefined {
  if (profile.id !== 'opencode-go' || requestId === undefined) {
    return undefined;
  }
  return { opencode: { sessionId: requestId.replace(/:f$/, '') } };
}

/** Sends one translation request through the AI SDK and reads the reply (TR-19, TR-20). */
async function translateBatch(
  options: OpenCodeProviderOptions,
  request: ProviderRequest,
): Promise<ProviderReply> {
  const { profile, apiKey, fetch, resolveFamily, sessionId } = options;
  const opencode = createOpenCode({ apiKey, baseURL: profile.baseUrl, fetch });
  let family: ApiFamily | null = null;
  try {
    family = (await resolveFamily?.(request.model, request.signal)) ?? null;
  } catch (error) {
    throw toTranslationError(error, request.signal);
  }
  const reply = await generateReply(
    familyModel(opencode, family ?? 'chat-completions', request.model),
    request,
    sessionOptions(profile, sessionId),
  );
  if (reply.finishReason === 'content-filter') {
    throw new TranslationError('refused', 'provider refused the reply');
  }
  if (reply.text === '') {
    throw new TranslationError('provider', 'provider reply is empty');
  }
  return parseReplyContent(reply.text);
}

/**
 * Creates the OpenCode provider for one profile. The caller injects the API
 * key, which the service worker reads (TR-24), and the fetch function, so a
 * test never reaches a real provider.
 */
export function createOpenCodeProvider(options: OpenCodeProviderOptions): Provider {
  const { profile, apiKey, fetch } = options;
  return {
    translate: (request) => translateBatch(options, request),
    listModels: async () =>
      (await fetchModels({ profile, apiKey, fetch })).map((model) => model.id),
  };
}

/** Resolves with the promise, or rejects with the signal's reason when it aborts first. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** Builds an entry for one profile, so its handle always uses its own profile. */
function entryForProfile(profile: ProviderProfile): ProviderEntry {
  return {
    profile,
    createHandle({ fetch }): ProviderHandle {
      const models = createCachedPromise<ListedModel[]>();

      /** The cached list of one key. */
      function list(apiKey: string): Promise<ListedModel[]> {
        return models.read(() => fetchModels({ profile, apiKey, fetch }));
      }

      /** The family of one model; an aborted lookup ends the attempt and drops the cache. */
      async function resolveFamily(
        apiKey: string,
        model: string,
        signal?: AbortSignal,
      ): Promise<ApiFamily | null> {
        const pending = list(apiKey);
        let listed: ListedModel[];
        try {
          listed = signal === undefined ? await pending : await abortable(pending, signal);
        } catch (error) {
          if (signal?.aborted === true) {
            models.clear(pending);
            throw error;
          }
          return null;
        }
        return listed.find((entry) => entry.id === model)?.family ?? null;
      }

      return {
        listModels: async (apiKey) => (await list(apiKey)).map((model) => model.id),
        clearModels() {
          models.clear();
        },
        createProvider: ({ apiKey, requestId }) =>
          createOpenCodeProvider({
            profile,
            apiKey,
            fetch,
            sessionId: requestId,
            resolveFamily: (model, signal) => resolveFamily(apiKey, model, signal),
          }),
      };
    },
  };
}

/** The OpenCode Go entry: its profile and the factory of its handle. */
export const OPENCODE_GO_ENTRY: ProviderEntry = entryForProfile(OPENCODE_GO_PROFILE);

/** The OpenCode Zen entry: its profile and the factory of its handle. */
export const OPENCODE_ZEN_ENTRY: ProviderEntry = entryForProfile(OPENCODE_ZEN_PROFILE);
