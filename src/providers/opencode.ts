import { z } from 'zod';
import type { Provider, ProviderReply, ProviderRequest } from '@/domain/provider';
import type { TranslatedParagraph } from '@/domain/translation';
import { TranslationError, type TranslationErrorCode } from '@/domain/translation';
import type { Fetch, ProviderEntry, ProviderProfile } from './types';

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

/** One translated paragraph in the model's reply. */
const ReplyParagraphSchema: z.ZodType<TranslatedParagraph> = z.object({
  id: z.string().min(1),
  text: z.string(),
});

/** The JSON content of the model's reply. */
const ReplyContentSchema: z.ZodType<ProviderReply> = z.object({
  translations: z.array(ReplyParagraphSchema),
});

/** The parts of the chat-completion envelope the adapter reads. */
interface ChatReply {
  choices: Array<{
    message: { content: string | null };
    finish_reason?: string | null;
  }>;
}

const ChatReplySchema: z.ZodType<ChatReply> = z.object({
  choices: z.array(
    z.object({
      message: z.object({ content: z.string().nullable() }),
      finish_reason: z.string().nullish(),
    }),
  ),
});

/** The model list body: the OpenAI list shape, of which only the IDs are used. */
interface ModelListResponse {
  data: Array<{ id: string }>;
}

const ModelListResponseSchema: z.ZodType<ModelListResponse> = z.object({
  data: z.array(z.object({ id: z.string().min(1) })),
});

/** The options of an OpenCode provider. */
export interface OpenCodeProviderOptions {
  profile: ProviderProfile;
  apiKey: string;
  fetch: Fetch;
}

/** Reads a response body as JSON, or returns null when it is not JSON. */
async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Parses a JSON string, or returns null when it is not JSON. */
function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Returns the error of a malformed provider reply. */
function malformedReply(): TranslationError {
  return new TranslationError('provider', 'provider reply is malformed');
}

/**
 * Maps a failed HTTP status to the error code of TR-20. It assumes a non-ok
 * status, so a 3xx is classified as a provider error.
 */
function codeForStatus(status: number): TranslationErrorCode {
  switch (status) {
    case 401:
    case 403:
      return 'invalid-key';
    case 429:
      return 'rate-limit';
    default:
      return status >= 400 && status < 500 ? 'bad-request' : 'provider';
  }
}

/** Reads Retry-After (seconds or an HTTP date) as milliseconds, or undefined when invalid. */
function readRetryAfterMs(response: Response): number | undefined {
  const value = response.headers.get('retry-after');
  if (value === null) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/**
 * Throws the mapped error of a failed HTTP status, carrying the provider's
 * retry delay when one is given.
 */
function throwForStatus(status: number, retryAfterMs?: number): never {
  throw new TranslationError(codeForStatus(status), `provider request failed: ${status}`, {
    retryAfterMs,
  });
}

/** Builds the headers and body of one translation request. */
function requestInit(apiKey: string, { model, messages }: ProviderRequest): RequestInit {
  return {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages,
      response_format: { type: 'json_object' },
    }),
  };
}

/** Sends the request with its signal, classifying a failure per TR-20. */
async function sendRequest(
  fetch: Fetch,
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal });
  } catch (error) {
    if (signal?.aborted === true) {
      if (signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError') {
        throw new TranslationError('timeout', 'provider request timed out');
      }
      throw error;
    }
    throw new TranslationError('provider', 'provider request failed');
  }
}

/** Reads the translated paragraphs from a successful response. */
async function readTranslations(response: Response): Promise<ProviderReply> {
  const reply = ChatReplySchema.safeParse(await readJsonBody(response));
  if (!reply.success) {
    throw malformedReply();
  }
  const choice = reply.data.choices[0];
  if (choice === undefined) {
    throw malformedReply();
  }
  if (choice.finish_reason === 'content_filter') {
    throw new TranslationError('refused', 'provider refused the reply');
  }
  if (choice.message.content === null) {
    throw new TranslationError('provider', 'provider reply is empty');
  }
  const content = ReplyContentSchema.safeParse(parseJsonText(choice.message.content));
  if (!content.success) {
    throw malformedReply();
  }
  return content.data;
}

/**
 * Lists the models available for one profile. The list is fetched at runtime
 * and is not a stored setting (TR-21).
 */
async function listModels({ profile, apiKey, fetch }: OpenCodeProviderOptions): Promise<string[]> {
  const response = await sendRequest(fetch, `${profile.baseUrl}/v1/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) {
    throwForStatus(response.status, readRetryAfterMs(response));
  }
  const body = ModelListResponseSchema.safeParse(await readJsonBody(response));
  if (!body.success) {
    throw malformedReply();
  }
  return body.data.data.map((model) => model.id);
}

/** Sends one translation request through the profile and reads the reply. */
async function translateBatch(
  { profile, apiKey, fetch }: OpenCodeProviderOptions,
  request: ProviderRequest,
): Promise<ProviderReply> {
  const url = `${profile.baseUrl}/openai/v1/chat/completions`;
  const response = await sendRequest(fetch, url, requestInit(apiKey, request), request.signal);
  if (!response.ok) {
    throwForStatus(response.status, readRetryAfterMs(response));
  }
  return readTranslations(response);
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
    listModels: () => listModels({ profile, apiKey, fetch }),
  };
}

/** Builds an entry for one profile, so its factory always uses its own profile. */
function entryForProfile(profile: ProviderProfile): ProviderEntry {
  return {
    profile,
    createProvider: (options) => createOpenCodeProvider({ ...options, profile }),
  };
}

/** The OpenCode Go entry: its profile and the factory of its adapter. */
export const OPENCODE_GO_ENTRY: ProviderEntry = entryForProfile(OPENCODE_GO_PROFILE);

/** The OpenCode Zen entry: its profile and the factory of its adapter. */
export const OPENCODE_ZEN_ENTRY: ProviderEntry = entryForProfile(OPENCODE_ZEN_PROFILE);
