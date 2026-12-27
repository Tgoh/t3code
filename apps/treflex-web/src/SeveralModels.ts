import { getAntigravitySendBlockReason } from "@t3tools/client-runtime/provider-setup";
import {
  action,
  type ActionGenerator,
  attempt,
  generateGuid,
  getData,
  handOff,
  open,
  type OpenGenerator,
  parallel,
  publishToNearest,
  resource,
  select,
  type SelectorGenerator,
} from "treflex";

import { draftableRecords, keepRecords } from "./contextRecords";
import type { IEnvironment } from "./Environment";
import type { IStartTurn, IWireModelSelection } from "./Infrastructure/commandEffects";
import { startTurnEffect } from "./Infrastructure/commandEffects";
import { isUnanswered, ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import { dispatchSelection, keepingModel, providerOf } from "./modelOptions";
import { keepInStash } from "./Stash";
import {
  draftChanged,
  dropOldRecords,
  effectiveModel,
  type IThreadSession,
  modelDisplay,
  storeDraft,
  storeFiles,
  uploadFiles,
} from "./ThreadSession";

declare module "treflex" {
  interface MessageRegistry {
    /** A new thread's message was sent to several models, each in a thread of its own. */
    "Thread/ModelsSent": IModelLaunch;
  }
}

/** The ids a start goes under, which it keeps for a retry when the server may have taken it. */
export interface IModelStart {
  ThreadId: string;
  CommandId: string;
  MessageId: string;
}

export interface IModelLaunch {
  /** The new thread the message was written in, which stays a draft. */
  ThreadId: string;
  Text: string;
  Files: IThreadSession["Attachments"];
  Starts: Array<{ Key: string; Selection: IWireModelSelection; Turn: IStartTurn }>;
}

/** Whether this thread can start several models: a new one, on a server that gives each a worktree. */
export function* offersSeveralModels(draft: IThreadSession): SelectorGenerator<boolean> {
  const config = (yield* getData(draft, "Replica"))?.Config;
  return (
    draft.NewThreadProjectId !== null &&
    config?.environment?.capabilities.requiredWorktreeBootstrap === true
  );
}

export interface IChosenModel {
  InstanceId: string;
  Model: string;
  Name: string;
  Driver: string | undefined;
}

/** The models the next send starts, or null while it goes to the one shown. */
export function* chosenModels(draft: IThreadSession): SelectorGenerator<IChosenModel[] | null> {
  if (draft.SeveralModels === undefined) return null;
  const providers = (yield* getData(draft, "Replica"))?.Providers ?? [];
  return draft.SeveralModels.map((selection) => ({
    InstanceId: selection.instanceId,
    Model: selection.model,
    ...modelDisplay(providers, selection),
  }));
}

// Follows multipleLabel in apps/web/src/components/chat/ProviderModelPicker.tsx.
export function chosenModelsLabel(chosen: readonly IChosenModel[]): string {
  const shown = chosen.slice(0, 2).map((model) => model.Name);
  return [...shown, ...(chosen.length > 2 ? [`${chosen.length - 2} more`] : [])].join(", ");
}

const isSame = (left: IWireModelSelection, right: IWireModelSelection | null) =>
  left.instanceId === right?.instanceId && left.model === right.model;

type ILaunchTurn = Omit<
  IStartTurn,
  "ThreadId" | "CommandId" | "MessageId" | "Attachments" | "ModelSelection"
>;

// Follows resolveMultipleModelTargets in apps/web/src/components/chat/chatViewSend.ts and
// useMultipleModelSend.ts beside it.
/** Sends a new thread's message to each model chosen, and empties the box for the next one. */
export function* sendToModels(draft: IThreadSession, turn: ILaunchTurn): OpenGenerator {
  const shown = yield* select(effectiveModel, draft);
  // The shown model's options change in the picker after it was chosen.
  const selections = (draft.SeveralModels ?? []).map((selection) =>
    isSame(selection, shown) ? shown! : selection,
  );
  const replica = yield* getData(draft, "Replica");
  for (const selection of selections) {
    const provider = replica?.Config?.providers.find(
      (held) => held.instanceId === selection.instanceId,
    );
    const reason =
      providerOf(replica?.Providers ?? [], selection) && provider?.status === "ready"
        ? getAntigravitySendBlockReason(provider, selection.model)
        : `Provider for ${selection.model} is unavailable.`;
    if (reason === null) continue;
    draft.SendError = reason;
    return;
  }
  const sent = { Text: turn.Text, FileIds: draft.Attachments.map((file) => file.Id) };
  const [failure, attachments] = yield* attempt(
    open(uploadFiles(resource(draft, "Composer/Files"), sent.FileIds)),
    ServerError,
  );
  if (failure) {
    draft.SendError = failure.message;
    return;
  }
  if (draftChanged(draft, sent)) {
    draft.SendError = "Draft changed while preparing this message. Review it and send again.";
    return;
  }
  const starts: IModelLaunch["Starts"] = [];
  draft.ModelStarts ??= {};
  // The object assigned is frozen, so the ids go in through the draft's own.
  const held = draft.ModelStarts;
  for (const selection of selections) {
    const provider = keepingModel(providerOf(replica?.Providers ?? [], selection), selection.model);
    const asked = { ...turn, ModelSelection: dispatchSelection(provider, selection) };
    const key = JSON.stringify([asked, sent.FileIds]);
    const ids: IModelStart = {
      ThreadId: held[key]?.ThreadId ?? (yield* generateGuid()),
      CommandId: held[key]?.CommandId ?? (yield* generateGuid()),
      MessageId: held[key]?.MessageId ?? (yield* generateGuid()),
    };
    held[key] = ids;
    starts.push({
      Key: key,
      Selection: selection,
      Turn: { ...asked, ...ids, Attachments: attachments },
    });
  }
  const launch: IModelLaunch = JSON.parse(
    JSON.stringify({
      ThreadId: draft.ThreadId,
      Text: draft.Draft,
      Files: draft.Attachments,
      Starts: starts,
    }),
  );
  draft.Draft = "";
  dropOldRecords(draft, launch.Text);
  draft.Attachments = [];
  delete draft.AttachmentError;
  delete draft.SendError;
  delete draft.UnansweredSend;
  yield* storeDraft(draft);
  yield* handOff(storeFiles(draft));
  yield* publishToNearest(draft, "Thread/ModelsSent", launch);
}

function* startOne(turn: IStartTurn): ActionGenerator<ServerError | null> {
  const [failure] = yield* attempt(startTurnEffect(turn), ServerError);
  return failure ?? null;
}

// Follows useMultipleModelSend in apps/web/src/components/chat/useMultipleModelSend.ts.
/** Starts a thread for each model. What fails to start goes back to the box it was sent from. */
export const startModels = action(function* startModels(
  draft: IEnvironment,
  launch: IModelLaunch,
): OpenGenerator {
  const failures = yield* open(parallel(...launch.Starts.map(({ Turn }) => startOne(Turn))));
  const failed = launch.Starts.filter((_, index) => failures[index] !== null);
  const started = launch.Starts.length - failed.length;
  if (started > 0)
    yield* toast({
      Kind: "success",
      Title: `Started ${started} thread${started === 1 ? "" : "s"} in background`,
    });
  const session = draft.Local.ThreadSessions[launch.ThreadId];
  for (const [index, start] of launch.Starts.entries()) {
    const failure = failures[index] as ServerError | null;
    if (failure === null || !isUnanswered(failure)) delete session?.ModelStarts?.[start.Key];
    if (failure !== null)
      yield* toast({
        Kind: "error",
        Title: `Could not start ${start.Selection.model}`,
        Description: failure.message,
      });
  }
  if (session === undefined) return;
  if (failed.length === 0) {
    yield* resource(session, "Composer/Files").forget(launch.Files.map((file) => file.Id));
    return;
  }
  keepRecords(session.Contexts, draftableRecords(launch.Starts[0]?.Turn.Context));
  const isFree =
    session.NewThreadProjectId !== null && session.Draft === "" && session.Attachments.length === 0;
  if (isFree) {
    session.Draft = launch.Text;
    session.Attachments = [...launch.Files];
    session.SeveralModels = failed.map((start) => start.Selection);
    yield* storeDraft(session);
    yield* handOff(storeFiles(session));
    return;
  }
  yield* stashFailed(draft, session, launch);
});

/**
 * Keeps a prompt that failed after its box was written in again. Stock offers it from a toast,
 * which a reload loses.
 */
function* stashFailed(
  draft: IEnvironment,
  session: IThreadSession,
  { Text, Files }: IModelLaunch,
): OpenGenerator {
  const held = resource(session, "Composer/Files");
  const ids = Files.map((file) => file.Id);
  const files = yield* open(held.stash(ids));
  const isKept =
    files !== undefined &&
    files.Refused === null &&
    (yield* keepInStash(draft, Text, session.Contexts, files)) === "kept";
  if (isKept) yield* held.forget(ids);
  else {
    session.Draft = [session.Draft.trimEnd(), Text].filter((text) => text !== "").join("\n\n");
    session.Attachments.push(...Files);
    yield* storeDraft(session);
    yield* handOff(storeFiles(session));
  }
  yield* toast({
    Kind: "error",
    Title: "A background prompt could not be sent",
    Description: isKept
      ? "Your newer draft is unchanged. The failed prompt is in the stash."
      : "The stash couldn't take it, so it was added after your newer draft.",
    Sticky: true,
  });
}
