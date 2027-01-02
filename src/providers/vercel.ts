import '@/schemas/zod';
import { AISDKError, APICallError, createGateway, RetryError } from 'ai';
import { ProviderError, type ProviderErrorCode } from '@/domain/failure';
import type { Provider } from '@/domain/provider';
import { z } from '@/schemas/zod';
import { createCachedPromise } from './cached-promise';
import { toProviderError } from './errors';
import { generateTranslations } from './generate';
import {
  codeForStatus,
  newMalformedReplyError,
  readJsonBody,
  readRetryAfterMs,
  retryAfterOf,
  sendListRequest,
  throwForStatus,
} from './http';
import type { Fetch, ProviderEntry, ProviderProfile } from './types';

/** The Vercel AI Gateway provider profile. */
export const VERCEL_PROFILE: ProviderProfile = {
  id: 'vercel',
  baseUrl: 'https://ai-gateway.vercel.sh',
};

/** The AI SDK Gateway base path under the provider origin. */
const GATEWAY_BASE_PATH = '/v4/ai';

/** One model entry of the Gateway REST model list. */
interface GatewayModelEntry {
  readonly id: string;
  readonly type?: string;
  readonly modalities?: { readonly output?: string[] };
}

/** The Gateway REST model list body. */
interface GatewayModelList {
  readonly data: readonly GatewayModelEntry[];
}

const GatewayModelListSchema: z.ZodType<GatewayModelList> = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      type: z.string().optional(),
      modalities: z
        .object({
          output: z.array(z.string()).optional(),
        })
        .optional(),
    }),
  ),
});

/** Whether a list entry is a language model with text output (TR-115, TR-63). */
function isTextLanguageModel(entry: GatewayModelEntry): boolean {
  if (entry.type !== undefined && entry.type !== 'language') {
    return false;
  }
  const output = entry.modalities?.output;
  return output === undefined || output.includes('text');
}

/** The shape of an AI SDK Gateway failure, which the SDK wraps. */
interface GatewayFailure extends Error {
  readonly statusCode?: unknown;
  readonly type?: unknown;
  readonly cause?: unknown;
}

/** Whether a failure carries the Gateway error shape (TR-20, TR-114). */
function isGatewayFailure(error: unknown): error is GatewayFailure {
  return (
    error instanceof Error && typeof error.name === 'string' && error.name.startsWith('Gateway')
  );
}

/** The Retry-After of a Gateway failure, read only from its underlying HTTP cause. */
function gatewayRetryAfterOf(error: GatewayFailure): number | undefined {
  return APICallError.isInstance(error.cause)
    ? retryAfterOf(error.cause.responseHeaders)
    : undefined;
}

/** Maps a Gateway failure by its HTTP status or error markers (TR-20). */
function gatewayCodeOf(error: GatewayFailure): ProviderErrorCode | null {
  if (error.type === 'timeout_error' || error.name === 'GatewayTimeoutError') {
    return 'timeout';
  }
  if (error.type === 'authentication_error' || error.name === 'GatewayAuthenticationError') {
    return 'invalid-key';
  }
  if (
    typeof error.statusCode !== 'number' &&
    AISDKError.isInstance(error) &&
    error.name === 'GatewayError'
  ) {
    return 'invalid-key';
  }
  if (typeof error.statusCode !== 'number') {
    return null;
  }
  return codeForStatus(error.statusCode);
}

/**
 * Maps a caught Vercel Gateway failure to our error (TR-20, TR-35, TR-114).
 * Gateway failures map by status and Retry-After; other AI SDK failures use
 * the shared provider mapper. Messages carry status only.
 */
export function toVercelProviderError(error: unknown, signal?: AbortSignal): ProviderError {
  if (signal?.aborted === true) {
    return toProviderError(error, signal);
  }
  if (RetryError.isInstance(error)) {
    return toVercelProviderError(error.lastError, signal);
  }
  if (isGatewayFailure(error)) {
    const code = gatewayCodeOf(error);
    if (code !== null) {
      const status =
        typeof error.statusCode === 'number' ? error.statusCode : code === 'timeout' ? 408 : 401;
      return new ProviderError(code, `provider request failed: ${status}`, {
        retryAfterMs: gatewayRetryAfterOf(error),
      });
    }
  }
  return toProviderError(error, signal);
}

/** The options of the Vercel provider. */
export interface VercelProviderOptions {
  readonly profile: ProviderProfile;
  readonly apiKey: string;
  readonly fetch: Fetch;
}

/**
 * Fetches the language models from the Gateway REST list endpoint. The list is
 * fetched at runtime and is not a stored setting (TR-115, TR-63).
 */
async function fetchModelIds({ profile, apiKey, fetch }: VercelProviderOptions): Promise<string[]> {
  const response = await sendListRequest(fetch, `${profile.baseUrl}/v1/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) {
    throwForStatus(response.status, readRetryAfterMs(response));
  }
  const body = GatewayModelListSchema.safeParse(await readJsonBody(response));
  if (!body.success) {
    throw newMalformedReplyError();
  }
  return body.data.data.filter(isTextLanguageModel).map((model) => model.id);
}

/**
 * Creates the Vercel provider: the AI SDK Gateway provider for translation and
 * the documented REST list for models. The caller injects the stored API key,
 * which is always passed as `apiKey`, and the fetch function, so a test never
 * reaches a real provider and the SDK never resolves an environment or OIDC
 * credential (TR-114, TR-24).
 */
export function createVercelProvider(options: VercelProviderOptions): Provider {
  const gateway = createGateway({
    apiKey: options.apiKey,
    baseURL: `${options.profile.baseUrl}${GATEWAY_BASE_PATH}`,
    fetch: options.fetch,
  });
  return {
    translate: (request) =>
      generateTranslations(gateway(request.model), request, undefined, toVercelProviderError),
    listModels: () => fetchModelIds(options),
  };
}

/** The Vercel entry: its profile and its handle with a cached model list. */
export const VERCEL_ENTRY: ProviderEntry = {
  profile: VERCEL_PROFILE,
  createHandle: ({ fetch, now, modelListTtlMs }) => {
    const models = createCachedPromise<string[]>({ ttlMs: modelListTtlMs, now });
    return {
      listModels: (apiKey) =>
        models.read(() => fetchModelIds({ profile: VERCEL_PROFILE, apiKey, fetch })),
      clearModels() {
        models.clear();
      },
      createProvider: ({ apiKey }) =>
        createVercelProvider({ profile: VERCEL_PROFILE, apiKey, fetch }),
    };
  },
};
