import type { StorageArea } from './area';

/** An in-memory storage area with recorded reads. */
export interface MemoryArea extends StorageArea {
  values: Map<string, unknown>;
  reads: Array<string | string[] | null>;
  removes: string[][];
}

/** Creates an in-memory storage area, optionally seeded with values. */
export function memoryArea(initial: Record<string, unknown> = {}): MemoryArea {
  const values = new Map(Object.entries(initial));
  const reads: Array<string | string[] | null> = [];
  const removes: string[][] = [];
  return {
    values,
    reads,
    removes,
    get(keys) {
      reads.push(keys);
      const names = keys === null ? [...values.keys()] : Array.isArray(keys) ? keys : [keys];
      return Promise.resolve(
        Object.fromEntries(
          names.filter((name) => values.has(name)).map((name) => [name, values.get(name)]),
        ),
      );
    },
    set(items) {
      for (const [name, value] of Object.entries(items)) {
        values.set(name, value);
      }
      return Promise.resolve();
    },
    remove(keys) {
      removes.push(keys);
      for (const name of keys) {
        values.delete(name);
      }
      return Promise.resolve();
    },
    keys() {
      return Promise.resolve([...values.keys()]);
    },
    getBytesInUse() {
      return Promise.resolve(0);
    },
    quotaBytes() {
      return 10 * 1024 * 1024;
    },
  };
}
