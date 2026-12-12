import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { PingRequestSchema, type PingResponse } from '@/messaging/protocol';

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: unknown) => {
    if (!PingRequestSchema.safeParse(message).success) {
      return undefined;
    }
    const reply: PingResponse = { type: 'pong' };
    return Promise.resolve(reply);
  });
});
