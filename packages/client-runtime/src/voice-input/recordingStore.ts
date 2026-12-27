const DATABASE_NAME = "t3code:voice-recordings";
const STORE_NAME = "recordings";
// Another tab may have saved a recording its draft has not persisted yet.
const PRUNE_MIN_AGE_MS = 60 * 60 * 1000;

interface StoredRecording {
  readonly file: File;
  readonly savedAt: number;
}

/**
 * Unsent recordings, kept in the browser. The server deletes pending uploads after a day, and an
 * in-app recording has no original file to attach again.
 *
 * `referencedNames` lists the recordings that drafts and stashed prompts still name, other tabs'
 * included. An older recording that isn't among them is deleted at the next save.
 */
export function createVoiceRecordingStore(referencedNames: () => ReadonlySet<string>) {
  let database: Promise<IDBDatabase> | undefined;

  const openDatabase = () =>
    (database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, 1);
      request.addEventListener("upgradeneeded", () => {
        request.result.createObjectStore(STORE_NAME);
      });
      request.addEventListener("success", () => {
        const db = request.result;
        const forget = () => {
          database = undefined;
          db.close();
        };
        db.addEventListener("close", forget);
        db.addEventListener("versionchange", forget);
        resolve(db);
      });
      request.addEventListener("error", () => {
        database = undefined;
        reject(request.error);
      });
    }));

  async function withStore<A>(
    mode: IDBTransactionMode,
    use: (store: IDBObjectStore) => IDBRequest<A> | void,
  ): Promise<A | undefined> {
    const transaction = (await openDatabase()).transaction(STORE_NAME, mode);
    const request = use(transaction.objectStore(STORE_NAME));
    await new Promise<void>((resolve, reject) => {
      transaction.addEventListener("complete", () => resolve());
      transaction.addEventListener("abort", () => reject(transaction.error));
      transaction.addEventListener("error", () => reject(transaction.error));
    });
    return request?.result;
  }

  async function prune(now: number): Promise<void> {
    const keep = referencedNames();
    await withStore("readwrite", (store) => {
      const request = store.openCursor();
      request.addEventListener("success", () => {
        const cursor = request.result;
        if (!cursor) return;
        const entry = cursor.value as StoredRecording;
        if (!keep.has(String(cursor.key)) && now - entry.savedAt > PRUNE_MIN_AGE_MS) {
          cursor.delete();
        }
        cursor.continue();
      });
    });
  }

  return {
    /**
     * Recording names are unique (`recording-<ms>.wav`), so the name keys the bytes. `now` is in
     * epoch milliseconds.
     */
    save(file: File, now: number): void {
      if (typeof indexedDB === "undefined") return;
      const entry: StoredRecording = { file, savedAt: now };
      void withStore("readwrite", (store) => store.put(entry, file.name))
        .then(() => prune(now))
        .catch(() => undefined);
    },

    async read(file: { readonly name: string; readonly sizeBytes: number }): Promise<File | null> {
      if (typeof indexedDB === "undefined") return null;
      try {
        const entry = (await withStore("readonly", (store) => store.get(file.name))) as
          | StoredRecording
          | undefined;
        return entry?.file instanceof File && entry.file.size === file.sizeBytes
          ? entry.file
          : null;
      } catch {
        return null;
      }
    },

    forget(name: string): void {
      if (typeof indexedDB === "undefined") return;
      void withStore("readwrite", (store) => store.delete(name)).catch(() => undefined);
    },
  };
}
