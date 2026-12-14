import { z } from 'zod';
import { TranslationError, type TranslationErrorCode } from '@/domain/errors';
import type { Provider, ProviderReply, ProviderRequest } from '@/domain/ports';
import type { TranslatedParagraph } from '@/domain/types';
import type { Fetch, ProviderProfile } from './types';

/** The OpenCode Go provider entry. */
export const OPENCODE_GO_PROFILE: ProviderProfile = {
  id: 'opencode-go',
  baseUrl: 'https://opencode.ai/zen/go/v1',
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
async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Parses a JSON string, or returns null when it is not JSON. */
function parseJson(text: string): unknown {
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

/** Maps an HTTP status to the error code of TR-20. */
function codeForStatus(status: number): TranslationErrorCode {
  switch (status) {
    case 401:
    case 403:
      return 'invalid-key';
    case 429:
      return 'rate-limit';
    default:
      return 'provider';
  }
}

/** Throws the mapped error of a failed HTTP response. */
function throwForStatus(status: number): never {
  throw new TranslationError(codeForStatus(status), `provider request failed: ${status}`);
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

/** Sends the request with its signal, mapping a network rejection to a provider error. */
async function sendRequest(
  fetch: Fetch,
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal });
  } catch {
    // A timeout or cancel signal is ACT-07's (TR-07, TR-18); revisit this catch then.
    throw new TranslationError('provider', 'provider request failed');
  }
}

/** Reads the translated paragraphs from a successful response. */
async function readTranslations(response: Response): Promise<ProviderReply> {
  const reply = ChatReplySchema.safeParse(await readJson(response));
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
  const content = ReplyContentSchema.safeParse(parseJson(choice.message.content));
  if (!content.success) {
    throw malformedReply();
  }
  return content.data;
}

/**
 * Creates the OpenCode provider for one profile. The caller injects the API
 * key, which the service worker reads (TR-24), and the fetch function, so a
 * test never reaches a real provider.
 */
export function createOpenCodeProvider({
  profile,
  apiKey,
  fetch,
}: OpenCodeProviderOptions): Provider {
  return {
    async translate(request) {
      const url = `${profile.baseUrl}/chat/completions`;
      const response = await sendRequest(fetch, url, requestInit(apiKey, request), request.signal);
      if (!response.ok) {
        throwForStatus(response.status);
      }
      return readTranslations(response);
    },
  };
}

/**
 * Lists the models available for one profile. The list is fetched at runtime
 * and is not a stored setting (TR-21).
 */
export async function listModels({
  profile,
  apiKey,
  fetch,
}: OpenCodeProviderOptions): Promise<string[]> {
  const response = await sendRequest(fetch, `${profile.baseUrl}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) {
    throwForStatus(response.status);
  }
  const body = ModelListResponseSchema.safeParse(await readJson(response));
  if (!body.success) {
    throw malformedReply();
  }
  return body.data.data.map((model) => model.id);
}
