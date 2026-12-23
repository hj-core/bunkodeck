import { z } from 'zod';
import type { ProviderReply } from '@/domain/provider';
import type { TranslatedParagraph } from '@/domain/translation';
import { newMalformedReplyError, parseJsonText } from './http';

/** One translated paragraph in the model's reply. */
export const ReplyParagraphSchema: z.ZodType<TranslatedParagraph> = z.object({
  id: z.string().min(1),
  text: z.string(),
});

/** The JSON content of the model's reply. */
export const ReplyContentSchema: z.ZodType<ProviderReply> = z.object({
  translations: z.array(ReplyParagraphSchema),
});

/** The body of one surrounding Markdown code fence, or null when the text is not one. */
function fencedText(text: string): string | null {
  const match = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(text.trim());
  return match?.[1] ?? null;
}

/**
 * Parses the model's JSON content into a reply, or throws the malformed-reply
 * error. The content is bare JSON, or the body of one surrounding code fence
 * (TR-19).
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
