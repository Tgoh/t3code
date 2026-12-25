// Follows useThreadSelectionStore in apps/web/src/threadSelectionStore.ts.

export interface IThreadSelection {
  Ids: ReadonlySet<string>;
  Anchor: string | null;
}

export const EMPTY_SELECTION: IThreadSelection = { Ids: new Set(), Anchor: null };

/** With nothing selected yet, the open thread joins the selection too. */
export function toggleSelected(
  selection: IThreadSelection,
  threadId: string,
  openThreadId: string | null = null,
): IThreadSelection {
  const ids = new Set(selection.Ids);
  if (ids.size === 0 && openThreadId !== null && openThreadId !== threadId) {
    ids.add(openThreadId);
    ids.add(threadId);
  } else if (ids.has(threadId)) ids.delete(threadId);
  else ids.add(threadId);
  const kept = selection.Anchor === threadId ? null : selection.Anchor;
  return { Ids: ids, Anchor: ids.has(threadId) ? threadId : kept };
}

/**
 * Adds the rows from the anchor to `threadId` in the sidebar's `order`. An empty selection's range
 * starts at the open thread.
 */
export function rangeSelectTo(
  selection: IThreadSelection,
  threadId: string,
  order: readonly string[],
  openThreadId: string | null = null,
): IThreadSelection {
  const ids = new Set(selection.Ids);
  const anchor = ids.size === 0 ? openThreadId : selection.Anchor;
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(threadId);
  if (anchor === null || from === -1 || to === -1) {
    ids.add(threadId);
    return { Ids: ids, Anchor: threadId };
  }
  for (const id of order.slice(Math.min(from, to), Math.max(from, to) + 1)) ids.add(id);
  return { Ids: ids, Anchor: anchor };
}

export function keepSelected(
  selection: IThreadSelection,
  keep: (threadId: string) => boolean,
): IThreadSelection {
  const ids = [...selection.Ids].filter(keep);
  if (ids.length === selection.Ids.size) return selection;
  const anchor = selection.Anchor !== null && keep(selection.Anchor) ? selection.Anchor : null;
  return { Ids: new Set(ids), Anchor: anchor };
}
