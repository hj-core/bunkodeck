import '@/schemas/zod';
import { createGoogle } from '@ai-sdk/google';
import { ProviderError } from '@/domain/failure';
import type { Provider } from '@/domain/provider';
import { z } from '@/schemas/zod';
import { createCachedPromise } from './cached-promise';
import { hasInvalidKeyReason } from './errors';
import { generateTranslations } from './generate';
import {
  newMalformedReplyError,
  readJsonBody,
  readRetryAfterMs,
  sendListRequest,
  throwForStatus,
} from './http';
import type { Fetch, ProviderEntry, ProviderProfile } from './types';

/** The Gemini provider profile. */
export const GEMINI_PROFILE: ProviderProfile = {
  id: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com',
};

/** The API version of the native Gemini API. */
const API_VERSION = 'v1beta';

/** The most models one list page can carry. */
const MODEL_PAGE_SIZE = 1000;

/** The most list pages followed, so a repeated token cannot loop. */
const MAX_MODEL_PAGES = 100;

/** The options of the Gemini provider. */
export interface GeminiProviderOptions {
  profile: ProviderProfile;
  apiKey: string;
  fetch: Fetch;
}

/** One page of the native model list. */
interface ModelListPage {
  models?: Array<{ name: string; supportedGenerationMethods?: string[] }>;
  nextPageToken?: string;
}

const ModelListPageSchema: z.ZodType<ModelListPage> = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1),
        supportedGenerationMethods: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  nextPageToken: z.string().optional(),
});

/**
 * Throws the mapped error of the native API: a 400 whose reason is
 * API_KEY_INVALID is an invalid key, and every other status follows TR-20.
 */
async function throwForNativeStatus(response: Response): Promise<never> {
  const retryAfterMs = readRetryAfterMs(response);
  if (response.status === 400 && hasInvalidKeyReason(await readJsonBody(response))) {
    throw new ProviderError('invalid-key', `provider request failed: ${response.status}`, {
      retryAfterMs,
    });
  }
  throwForStatus(response.status, retryAfterMs);
}

/**
 * Lists every model that supports generateContent, following the pages. The
 * list is fetched at runtime and is not a stored setting (TR-63).
 */
async function fetchModelIds({ profile, apiKey, fetch }: GeminiProviderOptions): Promise<string[]> {
  const models: string[] = [];
  let pageToken: string | undefined;
  let page = 0;
  do {
    page += 1;
    if (page > MAX_MODEL_PAGES) {
      throw new ProviderError('provider', 'model list has too many pages');
    }
    const url = new URL(`${profile.baseUrl}/${API_VERSION}/models`);
    url.searchParams.set('pageSize', String(MODEL_PAGE_SIZE));
    if (pageToken !== undefined) {
      url.searchParams.set('pageToken', pageToken);
    }
    const response = await sendListRequest(fetch, url.toString(), {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!response.ok) {
      await throwForNativeStatus(response);
    }
    const body = ModelListPageSchema.safeParse(await readJsonBody(response));
    if (!body.success) {
      throw newMalformedReplyError();
    }
    for (const model of body.data.models ?? []) {
      if ((model.supportedGenerationMethods ?? []).includes('generateContent')) {
        models.push(model.name.replace(/^models\//, ''));
      }
    }
    pageToken = body.data.nextPageToken;
  } while (pageToken !== undefined && pageToken !== '');
  return models;
}

/**
 * Creates the Gemini provider: the AI SDK for translation and the native list
 * for the models. The caller injects the API key, which the service worker
 * reads (TR-24), and the fetch function, so a test never reaches a real
 * provider.
 */
export function createGeminiProvider(options: GeminiProviderOptions): Provider {
  const google = createGoogle({ apiKey: options.apiKey, fetch: options.fetch });
  return {
    translate: (request) => generateTranslations(google(request.model), request),
    listModels: () => fetchModelIds(options),
  };
}

/** The Gemini entry: its profile and its handle with a cached model list. */
export const GEMINI_ENTRY: ProviderEntry = {
  profile: GEMINI_PROFILE,
  createHandle: ({ fetch, now, modelListTtlMs }) => {
    const models = createCachedPromise<string[]>({ ttlMs: modelListTtlMs, now });
    return {
      listModels: (apiKey) =>
        models.read(() => fetchModelIds({ profile: GEMINI_PROFILE, apiKey, fetch })),
      clearModels() {
        models.clear();
      },
      createProvider: ({ apiKey }) =>
        createGeminiProvider({ profile: GEMINI_PROFILE, apiKey, fetch }),
    };
  },
};
