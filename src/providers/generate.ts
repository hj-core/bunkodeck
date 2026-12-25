import { generateText } from 'ai';
import { ProviderError } from '@/domain/failure';
import type { ProviderReply, ProviderRequest } from '@/domain/provider';
import { toProviderError } from './errors';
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
    throw toProviderError(error, request.signal);
  });
  if (reply.finishReason === 'content-filter') {
    throw new ProviderError('refused', 'provider refused the reply');
  }
  if (reply.text === '') {
    throw new ProviderError('provider', 'provider reply is empty');
  }
  return parseReplyContent(reply.text);
}
