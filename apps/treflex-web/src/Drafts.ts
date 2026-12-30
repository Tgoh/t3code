import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import {
  action,
  type ActionGenerator,
  handOff,
  inFlight,
  select,
  type SelectorGenerator,
} from "treflex";

import { threadStarted } from "./checkout";
import { type IEnvironment, leaveThread, sessionOf } from "./Environment";
import { land } from "./homeDraft";
import {
  type INewThreadDraft,
  storeDraftEffect,
  storeDraftFilesEffect,
  storedNewThreadsEffect,
} from "./Infrastructure/draftMemory";
import { sidebarLayout } from "./Preferences";
import { type IThreadSession, send, storeDraft, storeFiles } from "./ThreadSession";
import { offerUndo } from "./ThreadUndo";

export interface IDrafts {
  /** The new threads' drafts this browser kept, as they were when the shell last synchronized. */
  Stored: INewThreadDraft[];
  /** The open draft as it was when it opened, so typing doesn't change or reorder its card. */
  Opened: INewThreadDraft | null;
}

export const getDefaultDrafts = (): IDrafts => ({ Stored: [], Opened: null });

export const hasContent = (draft: INewThreadDraft) => /\S/.test(draft.Text) || draft.Files > 0;

export const newestFirst = (left: INewThreadDraft, right: INewThreadDraft) =>
  (right.CreatedAt ?? "").localeCompare(left.CreatedAt ?? "") ||
  left.ThreadId.localeCompare(right.ThreadId);

export function newThreadDraft(session: IThreadSession | undefined): INewThreadDraft | null {
  if (session == null || session.NewThreadProjectId === null) return null;
  return {
    ThreadId: session.ThreadId,
    ProjectId: session.NewThreadProjectId,
    CreatedAt: session.CreatedAt ?? null,
    Text: session.Draft,
    Files: session.Attachments.length,
    ...(session.Group === undefined ? {} : { GroupId: session.Group.id }),
  };
}

export const isDiscarded = (draft: IEnvironment, threadId: string) =>
  draft.Local.ThreadUndo.Entries.some(
    (entry) => entry.Action === "discard" && entry.ThreadId === threadId,
  );

export function* readStoredDrafts(draft: IEnvironment): ActionGenerator {
  draft.Local.Drafts.Stored = (yield* storedNewThreadsEffect()).filter(hasContent);
}

// Follows useSidebarDrafts in apps/web/src/components/sidebar/SidebarDraftBlock.tsx.
/** The unsent new threads the sidebar lists above its threads, newest first. */
export function* draftCards(draft: IEnvironment): SelectorGenerator<INewThreadDraft[]> {
  const { Drafts: drafts, SelectedThreadId: selected, ThreadSessions: sessions } = draft.Local;
  const { Projects: projects, Threads: threads } = draft.Replica.Shell;
  const { Scope: scope } = yield* select(sidebarLayout, draft);
  const found = new Map(drafts.Stored.map((stored) => [stored.ThreadId, stored]));
  for (const threadId of Object.keys(sessions)) {
    const session = sessions[threadId]!;
    const shown =
      threadId !== selected
        ? newThreadDraft(session)
        : session.NewThreadProjectId !== null && drafts.Opened?.ThreadId === threadId
          ? drafts.Opened
          : null;
    if (shown === null) found.delete(threadId);
    else found.set(threadId, shown);
  }
  return [...found.values()]
    .filter(
      (held) =>
        hasContent(held) &&
        projects[held.ProjectId] !== undefined &&
        !draft.Local.Preferences.HiddenProjects.includes(held.ProjectId) &&
        (scope.length === 0 || scope.includes(held.ProjectId)) &&
        !threadStarted(threads[held.ThreadId]) &&
        !isDiscarded(draft, held.ThreadId),
    )
    .sort(newestFirst);
}

/** What a draft's card says: its first line as plain text, or how many files it holds. */
export function draftPreview(draft: INewThreadDraft): string {
  const text = assistantCitationsToPlainText(
    composerFileLinksToPlainText(
      replaceComposerContextReferences(draft.Text, (occurrence) => occurrence.label),
    ),
  )
    .trim()
    .split("\n", 1)[0]!;
  return text || `${draft.Files} ${draft.Files === 1 ? "attachment" : "attachments"}`;
}

// Follows discardComposerDraft in apps/web/src/lib/discardComposerDraft.ts.
/** Drops an unsent new thread. Its session stays until the undo lapses, so the undo can use it. */
export const discardDraft = action(function* discardDraft(
  draft: IEnvironment,
  threadId: string,
): ActionGenerator {
  const stored = draft.Local.Drafts.Stored.find((held) => held.ThreadId === threadId);
  if (draft.Local.ThreadSessions[threadId] === undefined && stored === undefined) return;
  const session = yield* sessionOf(draft, threadId, stored?.ProjectId);
  if (session.NewThreadProjectId === null || (yield* inFlight(send, session))) return;
  yield* storeDraftEffect({ ThreadId: threadId, Draft: null });
  yield* storeDraftFilesEffect({ ThreadId: threadId, Files: [] });
  yield* offerUndo(draft, { Action: "discard", ThreadId: threadId, Place: null, Steps: [] });
  yield* leaveThread(draft, threadId);
  yield* land(draft);
});

/** Puts a discarded draft back, or returns false when its project has gone since. */
export function* restoreDiscarded(draft: IEnvironment, threadId: string): ActionGenerator<boolean> {
  const session = draft.Local.ThreadSessions[threadId];
  if (session === undefined) return false;
  yield* storeDraft(session);
  yield* handOff(storeFiles(session));
  return true;
}
