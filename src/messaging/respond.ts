/** Sends one reply to the message sender. */
export type SendResponse = (reply?: unknown) => void;

/** The part of the message sender a listener reads. */
export interface MessageSender {
  tab?: { id?: number };
}

/** An `onMessage` listener: it claims a message by returning true, or ignores it. */
export type MessageListener = (
  message: unknown,
  sender: MessageSender,
  sendResponse: SendResponse,
) => true | undefined;

/** What a listener answers: a synchronous match and the asynchronous handler. */
export interface RespondOptions {
  /** Whether the message is ours, checked synchronously. */
  match: (message: unknown) => boolean;
  /** Handles one matched message; its reply is sent to the sender. */
  handle: (message: unknown, sender: MessageSender) => Promise<unknown>;
}

/**
 * Builds an `onMessage` listener that answers through `sendResponse`
 * (TR-06): it claims a message only when `match` accepts it synchronously,
 * returns `undefined` otherwise, and never returns a Promise, which Chrome
 * honours only from version 148.
 */
export function respondTo({ match, handle }: RespondOptions): MessageListener {
  return (message, sender, sendResponse) => {
    if (!match(message)) {
      return undefined;
    }
    try {
      void handle(message, sender).then(
        (reply) => sendResponse(reply),
        () => sendResponse(undefined),
      );
    } catch {
      sendResponse(undefined);
    }
    return true;
  };
}
