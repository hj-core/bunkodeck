import { z } from 'zod';
import type { Provider, ProviderMessage, ProviderReply, ProviderRequest } from '@/domain/provider';
import { TranslationError } from '@/domain/translation';
import { createCachedPromise } from './cached-promise';
import {
  newMalformedReplyError,
  readJsonBody,
  readRetryAfterMs,
  sendRequest,
  throwForStatus,
} from './http';
import { parseReplyContent } from './reply';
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

/** The finish reasons that mean the model refused or filtered the reply (TR-20). */
const REFUSAL_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
]);

/** The parts of a Gemini reply the adapter reads. */
interface GeminiReply {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

const GeminiReplySchema: z.ZodType<GeminiReply> = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }).optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
});

/** One page of the model list. */
interface GeminiModelList {
  models?: Array<{ name: string; supportedGenerationMethods?: string[] }>;
  nextPageToken?: string;
}

const GeminiModelListSchema: z.ZodType<GeminiModelList> = z.object({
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

/** The Gemini error body: the reason lives in the ErrorInfo details. */
interface GeminiError {
  error?: { details?: Array<{ reason?: string }> };
}

const GeminiErrorSchema: z.ZodType<GeminiError> = z.object({
  error: z
    .object({ details: z.array(z.object({ reason: z.string().optional() })).optional() })
    .optional(),
});

/** The options of the Gemini provider. */
export interface GeminiProviderOptions {
  profile: ProviderProfile;
  apiKey: string;
  fetch: Fetch;
}

/** Maps the conversation to Gemini contents; an assistant turn is the model role. */
function contentsOf(messages: ProviderMessage[]): Array<{
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}> {
  return messages.map((message) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: message.content }],
  }));
}

/** Builds the body of one translation request: the contents and the JSON output mode. */
function requestBody({ messages }: ProviderRequest): string {
  return JSON.stringify({
    contents: contentsOf(messages),
    generationConfig: { responseMimeType: 'application/json' },
  });
}

/** The URL of one model's generateContent method. */
function generateUrl(baseUrl: string, model: string): string {
  return `${baseUrl}/${API_VERSION}/models/${encodeURIComponent(model)}:generateContent`;
}

/** Whether a Gemini error body names an invalid API key. */
async function hasInvalidKeyReason(response: Response): Promise<boolean> {
  const body = GeminiErrorSchema.safeParse(await readJsonBody(response));
  return (
    body.success &&
    body.data.error?.details?.some((detail) => detail.reason === 'API_KEY_INVALID') === true
  );
}

/**
 * Throws the mapped Gemini error: a 400 whose error reason is API_KEY_INVALID is
 * an invalid key, and every other status follows TR-20.
 */
async function throwForGeminiStatus(response: Response): Promise<never> {
  const retryAfterMs = readRetryAfterMs(response);
  if (response.status === 400 && (await hasInvalidKeyReason(response))) {
    throw new TranslationError('invalid-key', `provider request failed: ${response.status}`, {
      retryAfterMs,
    });
  }
  throwForStatus(response.status, retryAfterMs);
}

/** Reads the translated paragraphs from a successful response. */
async function readTranslations(response: Response): Promise<ProviderReply> {
  const reply = GeminiReplySchema.safeParse(await readJsonBody(response));
  if (!reply.success) {
    throw newMalformedReplyError();
  }
  if (reply.data.promptFeedback?.blockReason !== undefined) {
    throw new TranslationError('refused', 'provider refused the reply');
  }
  const candidate = reply.data.candidates?.[0];
  if (candidate === undefined) {
    throw new TranslationError('provider', 'provider reply is empty');
  }
  if (candidate.finishReason !== undefined && REFUSAL_FINISH_REASONS.has(candidate.finishReason)) {
    throw new TranslationError('refused', 'provider refused the reply');
  }
  const text = (candidate.content?.parts ?? []).map((part) => part.text ?? '').join('');
  if (text === '') {
    throw new TranslationError('provider', 'provider reply is empty');
  }
  return parseReplyContent(text);
}

/** Sends one translation request and reads the reply. */
async function translateBatch(
  { profile, apiKey, fetch }: GeminiProviderOptions,
  request: ProviderRequest,
): Promise<ProviderReply> {
  const response = await sendRequest(
    fetch,
    generateUrl(profile.baseUrl, request.model),
    {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body: requestBody(request),
    },
    request.signal,
  );
  if (!response.ok) {
    await throwForGeminiStatus(response);
  }
  return readTranslations(response);
}

/**
 * Lists every model that supports generateContent, following the pages. The
 * list is fetched at runtime and is not a stored setting (TR-21).
 */
async function listModels({ profile, apiKey, fetch }: GeminiProviderOptions): Promise<string[]> {
  const models: string[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(`${profile.baseUrl}/${API_VERSION}/models`);
    url.searchParams.set('pageSize', String(MODEL_PAGE_SIZE));
    if (pageToken !== undefined) {
      url.searchParams.set('pageToken', pageToken);
    }
    const response = await sendRequest(fetch, url.toString(), {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!response.ok) {
      await throwForGeminiStatus(response);
    }
    const body = GeminiModelListSchema.safeParse(await readJsonBody(response));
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
 * Creates the Gemini provider. The caller injects the API key, which the
 * service worker reads (TR-24), and the fetch function, so a test never
 * reaches a real provider.
 */
export function createGeminiProvider(options: GeminiProviderOptions): Provider {
  return {
    translate: (request) => translateBatch(options, request),
    listModels: () => listModels(options),
  };
}

/** The Gemini entry: its profile and its handle with a cached model list. */
export const GEMINI_ENTRY: ProviderEntry = {
  profile: GEMINI_PROFILE,
  createHandle: ({ fetch }) => {
    const models = createCachedPromise<string[]>();
    return {
      listModels: (apiKey) =>
        models.read(() => listModels({ profile: GEMINI_PROFILE, apiKey, fetch })),
      clearModels() {
        models.clear();
      },
      createProvider: ({ apiKey }) =>
        createGeminiProvider({ profile: GEMINI_PROFILE, apiKey, fetch }),
    };
  },
};
