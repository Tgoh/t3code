export interface IJump {
  Key: string;
  /** Changes when the same file should show again. */
  Id: number;
}

const same = (a: IJump | null, b: IJump) => a?.Key === b.Key && a.Id === b.Id;

/**
 * The diff view's scroll to the file it was opened at, which waits until that file is listed.
 * Follows `createCodeViewFileReveal` in apps/web/src/components/diffs/useCodeViewFileReveal.ts:
 * the reader scrolling while patches load drops the wait, so a late file can't pull them back.
 */
export function createFileJump<J extends IJump>(
  listed: (key: string) => boolean,
  scrollTo: (jump: J) => void,
) {
  let pending: J | null = null;
  let done: J | null = null;
  return {
    request(jump: J | null) {
      if (jump === null || same(done, jump)) return;
      pending = jump;
      if (!listed(jump.Key)) return;
      done = jump;
      pending = null;
      scrollTo(jump);
    },
    cancel() {
      if (pending === null) return;
      done = pending;
      pending = null;
    },
  };
}
