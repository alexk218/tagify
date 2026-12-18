// Counts what IndexedDB is asked to read and write, per store, for regression tests
// and the TAGIFY_PERF=1 measurements. Sizes are JSON lengths: a stand-in for how much
// the browser structured-clones, not exact bytes on disk.
import { IDBIndex as FakeIDBIndex, IDBObjectStore as FakeIDBObjectStore } from "fake-indexeddb";
import { vi } from "vitest";

export interface StoreCounts { puts: number; putBytes: number; deletes: number; clears: number; reads: number; readRecords: number; readBytes: number; fullReads: number }
export type IdbCounts = Record<string, StoreCounts>;
/** A put of one record by its key (for example "bulkUndo" in the metadata store). */
export interface KeyedPut { store: string; key: unknown; bytes: number }

const empty = (): StoreCounts => ({ puts: 0, putBytes: 0, deletes: 0, clears: 0, reads: 0, readRecords: 0, readBytes: 0, fullReads: 0 });
const size = (value: unknown) => (value === undefined ? 0 : JSON.stringify(value)?.length ?? 0);

/** Starts counting; call `stop()` to restore IndexedDB. With `measureBytes: false`, sizes aren't computed (faster). */
export function countIdb({ measureBytes = true } = {}) {
  const counts: IdbCounts = {};
  const keyedPuts: KeyedPut[] = [];
  const keyedGets: Array<{ store: string; key: unknown }> = [];
  const of = (name: string) => (counts[name] ??= empty());
  const watchRead = (name: string, request: IDBRequest, full: boolean) => {
    const entry = of(name);
    entry.reads += 1;
    if (full) entry.fullReads += 1;
    request.addEventListener("success", () => {
      const result = request.result as unknown;
      entry.readRecords += Array.isArray(result) ? result.length : result === undefined ? 0 : 1;
      if (measureBytes) entry.readBytes += size(result);
    });
    return request;
  };
  const storeProto = FakeIDBObjectStore.prototype as unknown as Record<string, (...args: unknown[]) => IDBRequest>;
  const indexProto = FakeIDBIndex.prototype as unknown as Record<string, (...args: unknown[]) => IDBRequest>;
  const spies = [
    vi.spyOn(storeProto, "put").mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      const entry = of(this.name);
      const bytes = measureBytes ? size(args[0]) : 0;
      entry.puts += 1; entry.putBytes += bytes;
      const keyPath = this.keyPath;
      if (typeof keyPath === "string" && args[0] && typeof args[0] === "object") keyedPuts.push({ store: this.name, key: (args[0] as Record<string, unknown>)[keyPath], bytes });
      return original.put.apply(this, args);
    }),
    vi.spyOn(storeProto, "delete").mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      of(this.name).deletes += 1;
      return original.delete.apply(this, args);
    }),
    vi.spyOn(storeProto, "clear").mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      of(this.name).clears += 1;
      return original.clear.apply(this, args);
    }),
    vi.spyOn(storeProto, "get").mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      keyedGets.push({ store: this.name, key: args[0] });
      return watchRead(this.name, original.get.apply(this, args), false);
    }),
    vi.spyOn(storeProto, "getAll").mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      return watchRead(this.name, original.getAll.apply(this, args), (args[0] === undefined || args[0] === null) && args[1] === undefined);
    }),
    vi.spyOn(indexProto, "getAll").mockImplementation(function (this: IDBIndex, ...args: unknown[]) {
      return watchRead(`${this.objectStore.name}#${this.name}`, original.indexGetAll.apply(this, args), (args[0] === undefined || args[0] === null) && args[1] === undefined);
    }),
  ];
  return {
    counts, keyedPuts, keyedGets,
    of,
    reset() { for (const key of Object.keys(counts)) delete counts[key]; keyedPuts.length = 0; keyedGets.length = 0; },
    stop() { spies.forEach((spy) => spy.mockRestore()); },
  };
}

const original = {
  put: FakeIDBObjectStore.prototype.put,
  delete: FakeIDBObjectStore.prototype.delete,
  clear: FakeIDBObjectStore.prototype.clear,
  get: FakeIDBObjectStore.prototype.get,
  getAll: FakeIDBObjectStore.prototype.getAll,
  indexGetAll: FakeIDBIndex.prototype.getAll,
} as unknown as Record<string, (...args: unknown[]) => IDBRequest>;
