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

/** Parses the model's JSON content into a reply, or throws the malformed-reply error. */
export function parseReplyContent(text: string): ProviderReply {
  const content = ReplyContentSchema.safeParse(parseJsonText(text));
  if (!content.success) {
    throw newMalformedReplyError();
  }
  return content.data;
}
