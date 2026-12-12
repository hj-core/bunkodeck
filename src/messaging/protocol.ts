import { z } from 'zod';

/** A no-op request used to prove the message channel. */
export const PingRequestSchema = z.object({ type: z.literal('ping') });

/** The reply to a ping. */
export const PingResponseSchema = z.object({ type: z.literal('pong') });

/** Every message the extension sends. */
export const MessageSchema = z.discriminatedUnion('type', [PingRequestSchema]);

/** A no-op request used to prove the message channel. */
export type PingRequest = z.infer<typeof PingRequestSchema>;

/** The reply to a ping. */
export type PingResponse = z.infer<typeof PingResponseSchema>;

/** Every message the extension sends. */
export type Message = z.infer<typeof MessageSchema>;
