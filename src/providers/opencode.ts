import { z } from 'zod';
import type { Provider, ProviderReply, ProviderRequest } from '@/domain/provider';
import { TranslationError } from '@/domain/translation';
import {
  newMalformedReplyError,
  readJsonBody,
  readRetryAfterMs,
  sendRequest,
  throwForStatus,
} from './http';
import { parseReplyContent } from './reply';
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

/** Reads the translated paragraphs from a successful response. */
async function readTranslations(response: Response): Promise<ProviderReply> {
  const reply = ChatReplySchema.safeParse(await readJsonBody(response));
  if (!reply.success) {
    throw newMalformedReplyError();
  }
  const choice = reply.data.choices[0];
  if (choice === undefined) {
    throw newMalformedReplyError();
  }
  if (choice.finish_reason === 'content_filter') {
    throw new TranslationError('refused', 'provider refused the reply');
  }
  if (choice.message.content === null) {
    throw new TranslationError('provider', 'provider reply is empty');
  }
  return parseReplyContent(choice.message.content);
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
    throw newMalformedReplyError();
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
