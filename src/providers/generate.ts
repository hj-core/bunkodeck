import { generateText } from 'ai';
import type { ProviderReply, ProviderRequest } from '@/domain/provider';
import { TranslationError } from '@/domain/translation';
import { toTranslationError } from './errors';
import { parseReplyContent } from './reply';

/** The options one AI SDK text call takes. */
type GenerateOptions = Parameters<typeof generateText>[0];

/**
 * Calls one AI SDK model for the request and reads its reply as translation
 * JSON (TR-19, TR-20). A refusal is a refusal, and an empty reply is a
 * provider error; neither carries the request or the response body.
 */
export async function generateTranslations(
  model: GenerateOptions['model'],
  request: ProviderRequest,
  providerOptions?: GenerateOptions['providerOptions'],
): Promise<ProviderReply> {
  const reply = await generateText({
    model,
    messages: request.messages,
    maxRetries: 0,
    abortSignal: request.signal,
    providerOptions,
  }).catch((error: unknown) => {
    throw toTranslationError(error, request.signal);
  });
  if (reply.finishReason === 'content-filter') {
    throw new TranslationError('refused', 'provider refused the reply');
  }
  if (reply.text === '') {
    throw new TranslationError('provider', 'provider reply is empty');
  }
  return parseReplyContent(reply.text);
}
