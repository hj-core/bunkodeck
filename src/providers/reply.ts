import type { ProviderReply } from '@/domain/provider';
import { TranslatedParagraphSchema } from '@/schemas/records';
import { z } from '@/schemas/zod';
import { newMalformedReplyError, parseJsonText } from './http';

/** The JSON content of the model's reply. */
export const ReplyContentSchema: z.ZodType<ProviderReply> = z.object({
  translations: z.array(TranslatedParagraphSchema),
});

/** The body of one surrounding Markdown code fence, or null when the text is not one. */
function fencedText(text: string): string | null {
  const match = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(text.trim());
  return match?.[1] ?? null;
}

/**
 * Parses the model's JSON content into a reply, or throws the malformed-reply
 * error. The content is bare JSON, or the body of one surrounding code fence
 * (TR-16, TR-19).
 */
export function parseReplyContent(text: string): ProviderReply {
  const content = ReplyContentSchema.safeParse(parseJsonText(text));
  if (content.success) {
    return content.data;
  }
  const fenced = fencedText(text);
  const fencedContent =
    fenced === null ? null : ReplyContentSchema.safeParse(parseJsonText(fenced));
  if (fencedContent?.success !== true) {
    throw newMalformedReplyError();
  }
  return fencedContent.data;
}
