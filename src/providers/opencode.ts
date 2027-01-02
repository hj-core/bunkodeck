import '@/schemas/zod';
import { createOpenCode, type OpenCodeProvider } from '@opencode/ai-sdk-provider';
import type { Provider, ProviderReply, ProviderRequest } from '@/domain/provider';
import { z } from '@/schemas/zod';
import { abortable } from './abortable';
import { createCachedPromise } from './cached-promise';
import { toProviderError } from './errors';
import { generateTranslations } from './generate';
import {
  newMalformedReplyError,
  readJsonBody,
  readRetryAfterMs,
  sendListRequest,
  throwForStatus,
} from './http';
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
  readonly id: string;
  /** Null when the list names no text family, so the adapter falls back to chat. */
  readonly family: ApiFamily | null;
}

/** The model list body: the OpenAI list shape, with each model's API metadata. */
interface ModelListResponse {
  readonly data: ReadonlyArray<{ readonly id: string; readonly api?: unknown }>;
}

const ModelListResponseSchema: z.ZodType<ModelListResponse> = z.object({
  data: z.array(z.object({ id: z.string().min(1), api: z.unknown().optional() })),
});

/** The text API family named by one list item's `api` object, or null (TR-112). */
function familyOfApi(api: unknown): ApiFamily | null {
  if (typeof api !== 'object' || api === null) {
    return null;
  }
  const families = api as Record<string, unknown>;
  return (
    API_FAMILIES.find((family) => {
      const value = families[family];
      return value !== undefined && value !== null && value !== false;
    }) ?? null
  );
}

/** Fetches the models of one profile with their API family (TR-111, TR-63). */
async function fetchModels({
  profile,
  apiKey,
  fetch,
}: {
  readonly profile: ProviderProfile;
  readonly apiKey: string;
  readonly fetch: Fetch;
}): Promise<ListedModel[]> {
  const response = await sendListRequest(fetch, `${profile.baseUrl}/v1/models`, {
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
  readonly profile: ProviderProfile;
  readonly apiKey: string;
  readonly fetch: Fetch;
  /** Resolves the family of one model from the cached list (TR-112). */
  readonly resolveFamily?: (model: string, signal?: AbortSignal) => Promise<ApiFamily | null>;
  /** The conversation ID, which Go requires per request. */
  readonly sessionId?: string;
}

/** The AI SDK model of one API family (TR-112). */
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

/** The Go session option: one conversation per batch, a follow-up sharing its batch's session. */
function sessionOptions(
  profile: ProviderProfile,
  requestId: string | undefined,
): { opencode: { sessionId: string } } | undefined {
  if (profile.id !== 'opencode-go' || requestId === undefined) {
    return undefined;
  }
  return { opencode: { sessionId: requestId.replace(/:f\d+$/, '') } };
}

/** Sends one translation request through the AI SDK and reads the reply (TR-19, TR-20, TR-112). */
async function translateBatch(
  opencode: OpenCodeProvider,
  options: OpenCodeProviderOptions,
  request: ProviderRequest,
): Promise<ProviderReply> {
  const { profile, resolveFamily, sessionId } = options;
  let family: ApiFamily | null = null;
  try {
    family = (await resolveFamily?.(request.model, request.signal)) ?? null;
  } catch (error) {
    throw toProviderError(error, request.signal);
  }
  return generateTranslations(
    familyModel(opencode, family ?? 'chat-completions', request.model),
    request,
    sessionOptions(profile, sessionId),
  );
}

/**
 * Creates the OpenCode provider for one profile. The caller injects the API
 * key, which the service worker reads (TR-24), and the fetch function, so a
 * test never reaches a real provider.
 */
export function createOpenCodeProvider(options: OpenCodeProviderOptions): Provider {
  const { profile, apiKey, fetch } = options;
  const opencode = createOpenCode({ apiKey, baseURL: profile.baseUrl, fetch });
  return {
    translate: (request) => translateBatch(opencode, options, request),
    listModels: async () =>
      (await fetchModels({ profile, apiKey, fetch })).map((model) => model.id),
  };
}

/** Whether the signal has aborted, read afresh after an await. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** Builds an entry for one profile, so its handle always uses its own profile. */
function entryForProfile(profile: ProviderProfile): ProviderEntry {
  return {
    profile,
    createHandle({ fetch, now, modelListTtlMs }): ProviderHandle {
      const models = createCachedPromise<ListedModel[]>({ ttlMs: modelListTtlMs, now });

      /** The list of one key, from the shared cache only while its generation is current. */
      function list(apiKey: string, useCache: boolean): Promise<ListedModel[]> {
        const load = () => fetchModels({ profile, apiKey, fetch });
        return useCache ? models.read(load) : load();
      }

      /** The family of one model; an aborted lookup ends only its own attempt, keeping the shared load. */
      async function resolveFamily(
        apiKey: string,
        model: string,
        signal: AbortSignal | undefined,
        isModelListCurrent?: () => boolean,
      ): Promise<ApiFamily | null> {
        if (isAborted(signal)) {
          throw signal?.reason;
        }
        const pending = list(apiKey, isModelListCurrent === undefined || isModelListCurrent());
        let listed: ListedModel[];
        try {
          listed = signal === undefined ? await pending : await abortable(pending, signal);
        } catch (error) {
          if (isAborted(signal)) {
            throw error;
          }
          return null;
        }
        return listed.find((entry) => entry.id === model)?.family ?? null;
      }

      return {
        listModels: async (apiKey) => (await list(apiKey, true)).map((model) => model.id),
        clearModels() {
          models.clear();
        },
        createProvider: ({ apiKey, requestId, isModelListCurrent }) =>
          createOpenCodeProvider({
            profile,
            apiKey,
            fetch,
            sessionId: requestId,
            resolveFamily: (model, signal) =>
              resolveFamily(apiKey, model, signal, isModelListCurrent),
          }),
      };
    },
  };
}

/** The OpenCode Go entry: its profile and the factory of its handle. */
export const OPENCODE_GO_ENTRY: ProviderEntry = entryForProfile(OPENCODE_GO_PROFILE);

/** The OpenCode Zen entry: its profile and the factory of its handle. */
export const OPENCODE_ZEN_ENTRY: ProviderEntry = entryForProfile(OPENCODE_ZEN_PROFILE);
