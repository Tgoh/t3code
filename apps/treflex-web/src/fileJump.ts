/**
 * The diff view's scroll to the file it was opened at, which waits until that file is listed.
 * Follows `createCodeViewFileReveal` in apps/web/src/components/diffs/useCodeViewFileReveal.ts:
 * the reader scrolling while patches load drops the wait, so a late file can't pull them back.
 */
export function createFileJump(listed: (key: string) => boolean, scrollTo: (key: string) => void) {
  let pending: string | null = null;
  let done: string | null = null;
  return {
    request(key: string | null) {
      if (key === null || key === done) return;
      pending = key;
      if (!listed(key)) return;
      done = key;
      pending = null;
      scrollTo(key);
    },
    cancel() {
      if (pending === null) return;
      done = pending;
      pending = null;
    },
  };
}
