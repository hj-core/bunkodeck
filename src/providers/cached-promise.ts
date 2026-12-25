/** A promise that is loaded once and shared until it is cleared or its TTL expires. */
export interface CachedPromise<T> {
  /** Reads the cached promise, loading it when absent or expired. */
  read(load: () => Promise<T>): Promise<T>;
  /** Drops the cached promise, or only the given pending load. */
  clear(pending?: Promise<T>): void;
}

/** The timing options of a cached promise. */
export interface CachedPromiseOptions {
  /** The lifetime of a resolved value in milliseconds; omitted means no expiry. */
  readonly ttlMs?: number;
  /** The clock used to measure expiry; Date.now by default. */
  readonly now?: () => number;
}

/**
 * Creates a cached promise: the first read loads it, later reads share the
 * same promise, a failure drops it, and a clear makes the next read load
 * again. A successful value stays cached for the TTL from completion and is
 * refetched on the next read after expiry. A cleared in-flight load never
 * repopulates a newer cache.
 */
export function createCachedPromise<T>(options: CachedPromiseOptions = {}): CachedPromise<T> {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs;
  let cached: Promise<T> | undefined;
  let expiresAt: number | undefined;

  return {
    read(load) {
      if (cached !== undefined) {
        if (expiresAt === undefined || now() < expiresAt) {
          return cached;
        }
        cached = undefined;
        expiresAt = undefined;
      }
      const request = load();
      cached = request;
      expiresAt = undefined;
      request.then(
        () => {
          if (cached === request) {
            expiresAt = ttlMs === undefined ? undefined : now() + ttlMs;
          }
        },
        () => {
          if (cached === request) {
            cached = undefined;
            expiresAt = undefined;
          }
        },
      );
      return request;
    },
    clear(pending) {
      if (pending === undefined || cached === pending) {
        cached = undefined;
        expiresAt = undefined;
      }
    },
  };
}
