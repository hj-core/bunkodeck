import '@/schemas/zod';
import { createGoogle } from '@ai-sdk/google';
import { APICallError, RetryError } from 'ai';
import { ProviderError } from '@/domain/failure';
import type { Provider } from '@/domain/provider';
import { z } from '@/schemas/zod';
import { createCachedPromise } from './cached-promise';
import { toProviderError } from './errors';
import { generateTranslations } from './generate';
import {
  newMalformedReplyError,
  parseJsonText,
  readJsonBody,
  readRetryAfterMs,
  retryAfterOf,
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

/** Whether one Gemini error body names an invalid API key (TR-20). */
function hasInvalidKeyReason(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) {
    return false;
  }
  const error = (data as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const details = (error as { details?: unknown }).details;
  return (
    Array.isArray(details) &&
    details.some(
      (detail) =>
        typeof detail === 'object' &&
        detail !== null &&
        (detail as { reason?: unknown }).reason === 'API_KEY_INVALID',
    )
  );
}

/** Whether a Gemini failure names an invalid API key, in its data or its body (TR-20). */
function namesInvalidKey(error: APICallError): boolean {
  return (
    hasInvalidKeyReason(error.data) || hasInvalidKeyReason(parseJsonText(error.responseBody ?? ''))
  );
}

/**
 * Maps a caught Gemini failure to our error (TR-20, TR-35, TR-113): a 400
 * whose body names API_KEY_INVALID is an invalid key, and every other failure
 * uses the shared provider mapper. The message never carries a body or key.
 */
export function toGeminiProviderError(error: unknown, signal?: AbortSignal): ProviderError {
  if (signal?.aborted === true) {
    return toProviderError(error, signal);
  }
  if (RetryError.isInstance(error)) {
    return toGeminiProviderError(error.lastError, signal);
  }
  if (APICallError.isInstance(error) && error.statusCode === 400 && namesInvalidKey(error)) {
    return new ProviderError('invalid-key', `provider request failed: ${error.statusCode}`, {
      retryAfterMs: retryAfterOf(error.responseHeaders),
    });
  }
  return toProviderError(error, signal);
}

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
 * list is fetched at runtime and is not a stored setting (TR-113, TR-63).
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
    translate: (request) =>
      generateTranslations(google(request.model), request, undefined, toGeminiProviderError),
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
