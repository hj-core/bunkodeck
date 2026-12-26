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

/** What a listener answers: one synchronous parse and the asynchronous handler. */
export interface RespondOptions<T> {
  /** Parses the message once, returning `undefined` when it is not ours. */
  parse: (message: unknown) => T | undefined;
  /** Handles one parsed request; its reply is sent to the sender. */
  handle: (request: T, sender: MessageSender) => Promise<unknown>;
}

/**
 * Builds an `onMessage` listener that answers through `sendResponse`
 * (TR-03, TR-06): it parses a message synchronously once, claims it only when
 * the parse returns a request, passes that typed request to the handler,
 * returns `undefined` otherwise, and never returns a Promise, which Chrome
 * honours only from version 148.
 */
export function respondTo<T>({ parse, handle }: RespondOptions<T>): MessageListener {
  return (message, sender, sendResponse) => {
    const request = parse(message);
    if (request === undefined) {
      return undefined;
    }
    try {
      void handle(request, sender).then(
        (reply) => sendResponse(reply),
        () => sendResponse(undefined),
      );
    } catch {
      sendResponse(undefined);
    }
    return true;
  };
}
