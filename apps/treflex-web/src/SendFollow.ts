import { type ActionGenerator, select, transientKind } from "treflex";

import { freshDraft, type IEnvironment, selectThread } from "./Environment";
import { focusComposerEffect } from "./Infrastructure/composerRequests";
import { toast } from "./Infrastructure/toasts";
import { sidebarStops } from "./Preferences";
import type { ISendLeft, ISendSettled } from "./ThreadSession";

/** The threads below each one that is sending and moves on, as they stood when it sent. */
const nextStops = transientKind("SendFollow/NextStops", {
  Below: {} as Record<string, string[]>,
});

const isOpen = (draft: IEnvironment, threadId: string) =>
  draft.Local.View === null && draft.Local.SelectedThreadId === threadId;

function* openFresh(draft: IEnvironment, projectId: string): ActionGenerator<string> {
  const threadId = yield* freshDraft(draft, projectId);
  yield* selectThread(draft, threadId);
  yield* focusComposerEffect();
  return threadId;
}

// Follows the background and next sends in apps/web/src/components/chat/useComposerSend.ts, and
// planForwardNavigation without its wrap in apps/web/src/components/Sidebar.tsx.
/** Before the server answers: a new thread gives way to a fresh one, and a next send fixes its order. */
export function* leaveSent(draft: IEnvironment, sent: ISendLeft): ActionGenerator {
  const { ThreadId, ProjectId, Follow } = sent;
  if (Follow === "next") {
    // The send can move its own row, and another client can move the rest.
    const { Order, Parked } = yield* select(sidebarStops, draft);
    const index = Order.indexOf(ThreadId);
    const below = index === -1 ? [] : Order.slice(index + 1).filter((id) => !Parked.includes(id));
    (yield* nextStops(draft)).Below[ThreadId] = below;
    return;
  }
  if (ProjectId === null || !isOpen(draft, ThreadId)) return;
  const { Workspace } = sent;
  const session = draft.Local.ThreadSessions[yield* openFresh(draft, ProjectId)];
  if (session?.Workspace == null || Workspace === null) return;
  Object.assign(session.Workspace, Workspace);
}

/** Once the server answers: moves off a started thread, or says how a background start went. */
export function* arriveSent(draft: IEnvironment, sent: ISendSettled): ActionGenerator {
  const { ThreadId, Follow, Started, Failure } = sent;
  const stops = yield* nextStops(draft);
  const below = [...(stops.Below[ThreadId] ?? [])];
  delete stops.Below[ThreadId];
  if (Started) {
    if (isOpen(draft, ThreadId)) return;
    if (Failure === null)
      yield* toast({
        Kind: "success",
        Title: "Started in background",
        Open: { Label: "Open", ThreadId },
      });
    else
      yield* toast({
        Kind: "error",
        Title: "Background task failed",
        Description: Failure,
        Open: { Label: "Open draft", ThreadId },
      });
    return;
  }
  const projectId = draft.Replica.Shell.Threads[ThreadId]?.projectId;
  if (Failure !== null || projectId === undefined || !isOpen(draft, ThreadId)) return;
  const { Parked } = yield* select(sidebarStops, draft);
  const next = below.find(
    (id) => draft.Replica.Shell.Threads[id] !== undefined && !Parked.includes(id),
  );
  if (Follow === "background" || next === undefined) {
    yield* openFresh(draft, projectId);
    return;
  }
  yield* selectThread(draft, next);
  yield* focusComposerEffect();
}
