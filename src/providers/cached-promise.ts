/** A promise that is loaded once and shared until it is cleared. */
export interface CachedPromise<T> {
  /** Reads the cached promise, loading it on the first read. */
  read(load: () => Promise<T>): Promise<T>;
  /** Drops the cached promise, or only the given pending load. */
  clear(pending?: Promise<T>): void;
}

/**
 * Creates a cached promise: the first read loads it, later reads share the
 * same promise, a failure drops it, and a clear makes the next read load
 * again. A cleared in-flight load never repopulates a newer cache.
 */
export function createCachedPromise<T>(): CachedPromise<T> {
  let cached: Promise<T> | undefined;
  return {
    read(load) {
      if (cached !== undefined) {
        return cached;
      }
      const request = load();
      cached = request;
      request.catch(() => {
        if (cached === request) {
          cached = undefined;
        }
      });
      return request;
    },
    clear(pending) {
      if (pending === undefined || cached === pending) {
        cached = undefined;
      }
    },
  };
}
