const DATABASE_NAME = "treflex:server-copies";
const DATABASE_VERSION = 2;
const STORES = ["thread", "shell"] as const;
const BY_AGE = "SavedAt";

export type IDeviceStore = (typeof STORES)[number];

/** What the store holds: the text gzipped, with what a reader checks before unpacking it. */
export interface IDeviceRecord {
  Version: string;
  Sequence: number;
  /** In milliseconds. Missing from copies saved before it was recorded. */
  SavedAt?: number;
  Gzip: Uint8Array<ArrayBuffer>;
}

/** Copies each store keeps, the most recently saved. */
export const MAX_COPIES = 200;

// Follows THREAD_CACHE_MAX_JSON_LENGTH in packages/client-runtime/src/platform/threadCacheEncoding.ts.
export const MAX_TEXT_LENGTH = 4 * 1024 * 1024;

let current: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (current !== null) return current;
  const opened = new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    opening.addEventListener("upgradeneeded", () => {
      for (const name of STORES) {
        const store = opening.result.objectStoreNames.contains(name)
          ? opening.transaction!.objectStore(name)
          : opening.result.createObjectStore(name);
        if (!store.indexNames.contains(BY_AGE)) store.createIndex(BY_AGE, BY_AGE);
      }
    });
    opening.addEventListener("success", () => resolve(opening.result));
    opening.addEventListener("error", () => reject(opening.error));
  });
  const forget = () => {
    if (current === opened) current = null;
  };
  opened.then((database) => {
    database.addEventListener("close", forget);
    // Another tab upgrading the schema waits on this connection.
    database.addEventListener("versionchange", () => {
      forget();
      database.close();
    });
  }, forget);
  current = opened;
  return opened;
}

async function transact<A>(
  name: IDeviceStore,
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<A> | void,
): Promise<A | undefined> {
  const run = async () => {
    const transaction = (await openDatabase()).transaction(name, mode);
    const pending = use(transaction.objectStore(name));
    await new Promise<void>((resolve, reject) => {
      transaction.addEventListener("complete", () => resolve());
      transaction.addEventListener("abort", () => reject(transaction.error));
    });
    return pending?.result;
  };
  try {
    return await run();
  } catch (error) {
    // Browsers can drop a connection without a close event.
    if (!(error instanceof DOMException) || error.name !== "InvalidStateError") throw error;
    current = null;
    return await run();
  }
}

const nextTask = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

// In steps, because Chromium compresses a whole write in one main-thread task.
async function gzip(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const { readable, writable } = new CompressionStream("gzip");
  const writer = writable.getWriter();
  const packed = new Response(readable).arrayBuffer();
  const bytes = new TextEncoder().encode(text);
  for (let start = 0; start < bytes.length; start += 65_536) {
    await writer.write(bytes.subarray(start, start + 65_536));
    await nextTask();
  }
  await writer.close();
  return new Uint8Array(await packed);
}

const gunzip = (packed: Uint8Array<ArrayBuffer>): Promise<string> =>
  new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).text();

const warn = (what: string) => (error: unknown) => {
  console.warn(`[treflex-web] The device's copy could not be ${what}:`, error);
};

let changes: Promise<void> = Promise.resolve();

/** Runs changes one after another, so a removal asked for during a save isn't undone by it. */
function change(what: string, run: () => Promise<unknown>): Promise<void> {
  changes = changes.then(run).then(() => undefined, warn(what));
  return changes;
}

let refused = false;

/** Drops every copy, and keeps none until `allowCopies`. */
export function refuseCopies(): Promise<void> {
  refused = true;
  return keepOnlyCopiesOf(null);
}

export function allowCopies(): void {
  refused = false;
}

/**
 * Drops the oldest copies past the limit, in the transaction that saved `saved`, so tabs saving at
 * once can't exceed it.
 */
function dropOldest(store: IDBObjectStore, saved: string): void {
  const all = store.getAllKeys();
  // Answers after `all`, oldest first, and leaves out copies without a save time.
  const dated = store.index(BY_AGE).getAllKeys();
  dated.addEventListener("success", () => {
    const excess = all.result.length - MAX_COPIES;
    if (excess <= 0) return;
    const known = new Set(dated.result);
    const undated = all.result.filter((key) => !known.has(key));
    // The clock can move back, which would make the copy just saved the oldest.
    const oldest = [...undated, ...dated.result].filter((key) => key !== saved);
    for (const key of oldest.slice(0, excess)) store.delete(key);
  });
}

/**
 * Keeps `Text`, or drops the copy held when it's too long to keep. A copy of the same version from
 * a later sequence, which another tab may have written, stays. Never rejects.
 */
export function keepCopy(
  store: IDeviceStore,
  key: string,
  { Version, Sequence, Text }: { Version: string; Sequence: number; Text: string },
): Promise<void> {
  return change("saved", async () => {
    if (refused) return;
    if (Text.length > MAX_TEXT_LENGTH) {
      await transact(store, "readwrite", (held) => void held.delete(key));
      return;
    }
    const Gzip = await gzip(Text);
    const record: IDeviceRecord = { Version, Sequence, SavedAt: Date.now(), Gzip };
    await transact(store, "readwrite", (held) => {
      const stored: IDBRequest<IDeviceRecord | undefined> = held.get(key);
      stored.addEventListener("success", () => {
        const newer = stored.result?.Version === Version && stored.result.Sequence > Sequence;
        if (newer) return;
        held.put(record, key);
        dropOldest(held, key);
      });
    });
  });
}

/** Drops every copy but `environmentId`'s, or all of them for null. */
export const keepOnlyCopiesOf = (environmentId: string | null): Promise<void> =>
  change("cleared", async () => {
    for (const name of STORES) {
      await transact(name, "readwrite", (held) => {
        const keys = held.getAllKeys();
        keys.addEventListener("success", () => {
          for (const key of keys.result)
            if (environmentId === null || String(key).split(":")[0] !== environmentId)
              held.delete(key);
        });
      });
    }
  });

export const dropCopy = (store: IDeviceStore, key: string): Promise<void> =>
  change("removed", () => transact(store, "readwrite", (held) => void held.delete(key)));

/** Longer than any read that would beat the server, so a stuck database costs no more than this. */
const READ_LIMIT_MS = 1_000;

/**
 * The copy under `key`, once `check` has accepted it, or null. A copy from another version, or one
 * `check` throws on, is dropped. Never rejects.
 */
export async function readCopy<A>(
  store: IDeviceStore,
  key: string,
  version: string,
  check: (value: unknown) => A,
): Promise<A | null> {
  const read = async (): Promise<A | null> => {
    const record = await transact<IDeviceRecord | undefined>(store, "readonly", (held) =>
      held.get(key),
    );
    if (record === undefined) return null;
    try {
      if (record.Version !== version) throw new Error(`It is version ${record.Version}.`);
      return check(JSON.parse(await gunzip(record.Gzip)));
    } catch (error) {
      warn("read")(error);
      void dropCopy(store, key);
      return null;
    }
  };
  let limit: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    limit = setTimeout(() => resolve(null), READ_LIMIT_MS);
  });
  try {
    return await Promise.race([read(), late]);
  } catch (error) {
    warn("read")(error);
    return null;
  } finally {
    clearTimeout(limit);
  }
}
