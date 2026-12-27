import type { ProviderGateway } from '@/providers/registry';

/** The interval between keep-alive pings (TR-56). */
export const KEEP_ALIVE_INTERVAL_MS = 20_000;

/** The timer functions the keep-alive uses, injected so tests never wait. */
export interface KeepAliveTimers {
  /** Schedules the callback every intervalMs and returns its handle. */
  setInterval(callback: () => void, intervalMs: number): unknown;
  /** Clears the interval with the handle setInterval returned. */
  clearInterval(handle: unknown): void;
}

/** What the keep-alive needs: the trivial extension API call and its timers. */
export interface KeepAliveOptions {
  /** Calls the trivial extension API that resets the worker inactivity timer. */
  readonly ping: () => unknown;
  /** The timer functions, by default the global interval functions. */
  readonly timers?: KeepAliveTimers;
}

/** Keeps the worker alive while at least one wrapped provider call is pending. */
export interface KeepAlive {
  /** Runs one provider call, sharing one interval across concurrent calls. */
  run<T>(operation: () => Promise<T>): Promise<T>;
}

/** The default timer functions of the worker. */
const DEFAULT_TIMERS: KeepAliveTimers = {
  setInterval(callback, intervalMs) {
    return globalThis.setInterval(callback, intervalMs);
  },
  clearInterval(handle) {
    globalThis.clearInterval(handle as ReturnType<typeof setInterval>);
  },
};

/**
 * Creates the worker keep-alive: one 20 s interval calls the trivial extension
 * API while at least one wrapped call is pending, and clears when the last one
 * settles (TR-56). A failed ping is ignored and never rejects an operation.
 */
export function createKeepAlive({ ping, timers = DEFAULT_TIMERS }: KeepAliveOptions): KeepAlive {
  let active = 0;
  let running = false;
  let interval: unknown;

  /** Calls the ping once, swallowing a synchronous throw or a rejected promise. */
  function pingOnce(): void {
    void Promise.resolve()
      .then(() => ping())
      .catch(() => undefined);
  }

  /** Starts the single shared interval. */
  function start(): void {
    if (running) {
      return;
    }
    interval = timers.setInterval(pingOnce, KEEP_ALIVE_INTERVAL_MS);
    running = true;
  }

  /** Clears the shared interval. */
  function stop(): void {
    if (!running) {
      return;
    }
    running = false;
    timers.clearInterval(interval);
    interval = undefined;
  }

  return {
    async run<T>(operation: () => Promise<T>): Promise<T> {
      active += 1;
      try {
        if (active === 1) {
          start();
        }
        return await operation();
      } finally {
        active -= 1;
        if (active === 0) {
          stop();
        }
      }
    },
  };
}

/**
 * Wraps only the provider gateway's translate call with the keep-alive, so
 * model-list calls never start the interval (TR-56).
 */
export function keepAliveProviderCalls(
  gateway: ProviderGateway,
  keepAlive: KeepAlive,
): ProviderGateway {
  return {
    list: () => gateway.list(),
    listModels: (provider, options) => gateway.listModels(provider, options),
    clearModels: (provider) => gateway.clearModels(provider),
    translate: (input) => keepAlive.run(() => gateway.translate(input)),
    cancel: (requestId) => gateway.cancel(requestId),
  };
}
