import { applyTerminalMetadataStreamEvent } from "@t3tools/client-runtime/state/terminal";
import {
  DEFAULT_CLIENT_SETTINGS,
  type TerminalMetadataStreamEvent,
  type TerminalSummary,
} from "@t3tools/contracts";
import { nextTerminalId } from "@t3tools/shared/terminalLabels";
import { resolveTerminalSessionLabel } from "@t3tools/shared/terminalLabelsCopy";
import {
  attempt,
  closeResource,
  entity,
  generateGuid,
  getData,
  handOff,
  type ActionGenerator,
  type OpenGenerator,
  type ReceiverId,
  type SelectorGenerator,
  isEnded,
  open,
  openResource,
  publishToNearest,
  receiver,
  resource,
  select,
  named,
  type ResourceDeliveryOf,
  transientKind,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import { checkout, type IThreadPart } from "./checkout";
import { terminalFont } from "./appearanceVariables";
import type { IColorScheme } from "./colorScheme";
import { appliedTheme } from "./themes";
import type { IEnvironment } from "./Environment";
import { closeTerminalEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { runScriptEffect } from "./Infrastructure/sourceControlEffects";
import { typingElsewhereEffect } from "./Infrastructure/terminalFocus";
import {
  DEFAULT_TERMINAL_HEIGHT,
  type IObservedTerminals,
  type IRememberedTerminal,
  type ITerminalLaunch,
  rememberedTerminalEffect,
  rememberTerminalEffect,
} from "./Infrastructure/terminalMemory";
import { toastFailure } from "./Infrastructure/toasts";
import type { ITerminalStatus } from "./Infrastructure/terminalSession";
import { reusableShell } from "./projectScripts";
import { type ITerminalSurface, surfaceId, terminalOf, terminalTabsOf } from "./RightPanel";
import type { ITerminalFont } from "./terminalFont";
import {
  activateTerminal,
  EMPTY_TERMINAL_LAYOUT,
  type ISplitDirection,
  type ITerminalLayout,
  neighbourTerminal,
  normalizeLayout,
  placeTerminal,
  reconcileLayout,
  removeTerminal,
} from "./terminalLayout";

declare module "treflex" {
  interface ResourceRegistry {
    "Terminal/Session": { type: "terminalSession" };
  }
  interface MessageRegistry {
    "Terminal/ShellEnded": { TerminalId: string };
    /** A shell whose tab the person closed, for the thread's drawer to end on the server. */
    "Terminal/ShellLeft": { ThreadId: string; TerminalId: string };
    /** A right panel tab's shells changed. `ClosedHere` when one was closed from this client. */
    "Terminal/TabChanged": { ThreadId: string; ClosedHere: boolean };
  }
}

/** One shell in the drawer or a right panel tab, alone or a pane of a split. */
export interface ITerminalShell extends IThreadPart<ITerminalShell> {
  TerminalId: string;
  Launch: ITerminalLaunch;
  Error?: string;
  Status: ITerminalStatus | null;
  /** The emulator takes focus when it mounts, which a reattach doesn't want. */
  FocusOnMount: boolean;
}

/** A thread's drawer, or one of its right panel's terminal tabs, whose layout is a single group. */
export interface ITerminal extends IThreadPart<ITerminal> {
  readonly $Receiver?: ReceiverId<ITerminal>;
  InPanel: boolean;
  /** Its shells are attached. For a tab, it's the one on screen. */
  Open: boolean;
  Height: number;
  Layout: ITerminalLayout;
  /** By terminal id, one for each id in the layout. */
  Shells: Record<string, ITerminalShell>;
  Observed?: IObservedTerminals;
  Error?: string;
}

/** Every thread's shells on the server, whichever client or agent opened them. */
export interface IServerTerminals {
  /** Changes when the server restarts, which starts it with an empty list. */
  SnapshotId: string;
  List: ReadonlyArray<TerminalSummary>;
}

export function* applyTerminalEvent(
  held: IServerTerminals | null,
  event: TerminalMetadataStreamEvent,
): ActionGenerator<IServerTerminals | null> {
  if (event.type === "snapshot")
    return { SnapshotId: event.managerId ?? (yield* generateGuid()), List: event.terminals };
  if (held === null) return null;
  return {
    SnapshotId: held.SnapshotId,
    List: applyTerminalMetadataStreamEvent(held.List, event),
  };
}

export function getDefaultTerminal(
  environmentId: string,
  threadId: string,
): Omit<ITerminal, "$Id"> {
  return {
    $Receiver: TerminalReceiver.id,
    EnvironmentId: environmentId,
    ThreadId: threadId,
    InPanel: false,
    Open: false,
    Height: DEFAULT_TERMINAL_HEIGHT,
    Layout: EMPTY_TERMINAL_LAYOUT,
    Shells: {},
  };
}

function* terminalLaunch(draft: IThreadPart): SelectorGenerator<ITerminalLaunch | null> {
  const held = yield* checkout(draft);
  if (held === null) return null;
  return { Cwd: held.Cwd, WorktreePath: held.WorktreePath, ProjectRoot: held.ProjectRoot };
}

function* isThreadSelected(draft: IThreadPart): SelectorGenerator<boolean> {
  const selection = yield* getData(draft, "Selection");
  return selection?.SelectedThreadId === draft.ThreadId;
}

interface ITerminalLook {
  Scheme: IColorScheme;
  Font: ITerminalFont;
}

function* terminalLook(draft: IThreadPart): SelectorGenerator<ITerminalLook> {
  const selection = yield* getData(draft, "Selection");
  const settings = selection?.ClientSettings ?? DEFAULT_CLIENT_SETTINGS;
  return {
    Scheme:
      selection === undefined
        ? "light"
        : appliedTheme(selection.Themes, selection.Preferences.AppearanceMode, selection.SystemDark)
            .Scheme,
    Font: terminalFont(selection?.Preferences.SeparateFonts ?? null, settings),
  };
}

function* attachShell(shell: ITerminalShell, look: ITerminalLook): ActionGenerator {
  yield* openResource(shell, "Terminal/Session", {
    type: "terminalSession",
    action: Session,
    params: {
      EnvironmentId: shell.EnvironmentId,
      ThreadId: shell.ThreadId,
      TerminalId: shell.TerminalId,
      Cwd: shell.Launch.Cwd,
      WorktreePath: shell.Launch.WorktreePath,
      ProjectRoot: shell.Launch.ProjectRoot,
      Adopted: shell.Launch.Adopted === true,
    },
  });
  yield* resource(shell, "Terminal/Session").setLook(look.Scheme, look.Font);
}

/** The thread's shells as the server lists them, or null before it has. */
function* listedShells(draft: IThreadPart): SelectorGenerator<TerminalSummary[] | null> {
  const server = (yield* getData(draft, "Replica"))?.Terminals ?? null;
  return server?.List.filter((held) => held.threadId === draft.ThreadId) ?? null;
}

/** Where a shell runs, for the paths in its output. */
export function* shellFolder(draft: ITerminalShell): SelectorGenerator<string> {
  const listed = yield* listedShells(draft);
  return listed?.find((held) => held.terminalId === draft.TerminalId)?.cwd ?? draft.Launch.Cwd;
}

// Follows terminalLaunchLocationsById in apps/web/src/components/PersistentThreadTerminals.tsx.
function* attachAll(draft: ITerminal, focusId: string | null): ActionGenerator {
  const look = yield* select(terminalLook, draft);
  const listed = yield* select(listedShells, draft);
  const launch = yield* select(terminalLaunch, draft);
  for (const shell of Object.values(draft.Shells)) {
    shell.FocusOnMount = shell.TerminalId === focusId;
    // The server starts one it doesn't have, and ignores the folder for one that's running.
    if (launch !== null && !listed?.some((held) => held.terminalId === shell.TerminalId))
      shell.Launch = { ...shell.Launch, ...launch };
    yield* attachShell(shell, look);
  }
}

function* detachShell(shell: ITerminalShell): ActionGenerator {
  shell.Status = null;
  yield* closeResource(shell, "Terminal/Session");
}

function* detachAll(draft: ITerminal): ActionGenerator {
  for (const shell of Object.values(draft.Shells)) yield* detachShell(shell);
}

export const launchesOf = (draft: ITerminal): Record<string, ITerminalLaunch> =>
  Object.fromEntries(Object.values(draft.Shells).map((shell) => [shell.TerminalId, shell.Launch]));

/** The right panel's terminal tabs, in their shown order. */
function* terminalTabs(draft: IThreadPart): SelectorGenerator<ITerminalSurface[]> {
  const session = (yield* getData(draft, "Selection"))?.ThreadSessions[draft.ThreadId];
  return session === undefined ? [] : terminalTabsOf(session.Panels.Right);
}

function* remember(draft: ITerminal, closedHere = false): ActionGenerator {
  if (draft.InPanel) {
    yield* publishToNearest(draft, "Terminal/TabChanged", {
      ThreadId: draft.ThreadId,
      ClosedHere: closedHere,
    });
    return;
  }
  // The tabs rely on what the drawer observed to tell which of their shells ended while away.
  const empty =
    draft.Layout.TerminalIds.length === 0 && (yield* select(terminalTabs, draft)).length === 0;
  const terminal: IRememberedTerminal | null = empty
    ? null
    : {
        Open: draft.Open,
        Height: draft.Height,
        Layout: draft.Layout,
        Launches: launchesOf(draft),
        ...(draft.Observed === undefined ? {} : { Observed: draft.Observed }),
      };
  yield* rememberTerminalEffect({ ThreadId: draft.ThreadId, Terminal: terminal });
}

function* addShell(
  draft: ITerminal,
  terminalId: string,
  launch: ITerminalLaunch,
): ActionGenerator<ITerminalShell> {
  draft.Shells[terminalId] = yield* entity<ITerminalShell>({
    EnvironmentId: draft.EnvironmentId,
    ThreadId: draft.ThreadId,
    TerminalId: terminalId,
    Launch: launch,
    Status: null,
    FocusOnMount: false,
  });
  return draft.Shells[terminalId]!;
}

const followLook = action(function* followLook(draft: ITerminal): ActionGenerator {
  if (!draft.Open) return;
  const look = yield* select(terminalLook, draft);
  for (const shell of Object.values(draft.Shells)) {
    yield* resource(shell, "Terminal/Session").setLook(look.Scheme, look.Font);
  }
});

/** Gives the open thread's shells the color scheme and font held now. */
export function* applyTerminalLook(draft: IEnvironment): ActionGenerator {
  const session = draft.Local.ThreadSessions[draft.Local.SelectedThreadId ?? ""];
  if (session === undefined) return;
  yield* handOff(followLook(session.Terminal));
  for (const tab of yield* select(terminalTabs, session)) yield* handOff(followLook(tab.Panel));
}

/** Puts back the drawer this device left. */
function* recall(draft: ITerminal): ActionGenerator {
  if (draft.Layout.TerminalIds.length > 0) return;
  const held = yield* rememberedTerminalEffect({ ThreadId: draft.ThreadId });
  if (held === null) return;
  if (held.Observed !== undefined) draft.Observed ??= held.Observed;
  const layout = normalizeLayout(held.Layout);
  const launched = layout.TerminalIds.filter((id) => held.Launches[id] !== undefined);
  if (launched.length === 0) return;
  let kept = layout;
  for (const id of layout.TerminalIds) {
    if (!launched.includes(id)) kept = removeTerminal(kept, id);
  }
  draft.Layout = kept;
  draft.Height = held.Height;
  draft.Open = held.Open;
  for (const id of kept.TerminalIds) yield* addShell(draft, id, held.Launches[id]!);
}

/** Leaves the keyboard where it is when another client's change puts a different shell in front. */
function holdFocus(draft: ITerminal) {
  for (const shell of Object.values(draft.Shells)) shell.FocusOnMount = false;
}

/** Drops the shells the layout has lost. */
function pruneShells(draft: ITerminal) {
  for (const { TerminalId } of Object.values(draft.Shells))
    if (!draft.Layout.TerminalIds.includes(TerminalId)) delete draft.Shells[TerminalId];
}

const dropShells = action(function* dropShells(
  draft: ITerminal,
  gone: readonly string[],
): ActionGenerator {
  draft.Layout = reconcileLayout(draft.Layout, [], gone);
  pruneShells(draft);
  holdFocus(draft);
  yield* remember(draft);
});

/** On a thread's drawer: the shells being ended, in its tabs too, which the server may still list. */
const closing = transientKind("Terminal/Closing", { Ids: [] as string[] });

function* closingIds(draft: IThreadPart): SelectorGenerator<string[]> {
  const session = (yield* getData(draft, "Selection"))?.ThreadSessions[draft.ThreadId];
  return session === undefined ? [] : (yield* closing(session.Terminal)).Ids;
}

/** The thread's shells on the server, or null until they're known. */
function* serverShells(draft: ITerminal): SelectorGenerator<IServerTerminals | null> {
  const server = (yield* getData(draft, "Replica"))?.Terminals ?? null;
  if (server === null) return null;
  return {
    SnapshotId: server.SnapshotId,
    List: server.List.filter((held) => held.threadId === draft.ThreadId),
  };
}

/**
 * Matches the drawer to the thread's shells on the server, less those in the right panel's tabs,
 * and returns the ones it added. The panel's tabs lose the shells the server dropped.
 */
function* reconcile(draft: ITerminal): ActionGenerator<ITerminalShell[]> {
  const server = yield* select(serverShells, draft);
  const launch = yield* select(terminalLaunch, draft);
  if (server === null || launch === null) return [];
  const summaries = new Map(server.List.map((held) => [held.terminalId, held]));
  const listed = [...summaries.keys()];
  const observed =
    draft.Observed?.SnapshotId === server.SnapshotId ? [...draft.Observed.TerminalIds] : null;
  if (observed?.length === listed.length && observed.every((id) => summaries.has(id))) return [];
  const gone = (observed ?? []).filter((id) => !summaries.has(id));
  const inTabs = new Set<string>();
  for (const { Panel } of yield* select(terminalTabs, draft)) {
    const { TerminalIds } = Panel.Layout;
    for (const id of TerminalIds) inTabs.add(id);
    if (TerminalIds.some((id) => gone.includes(id))) yield* handOff(dropShells(Panel, gone));
  }
  const ending = yield* select(closingIds, draft);
  const previousId = draft.Layout.ActiveTerminalId;
  draft.Layout = reconcileLayout(
    draft.Layout,
    listed.filter((id) => !inTabs.has(id) && !ending.includes(id)),
    observed ?? [],
  );
  draft.Observed = { SnapshotId: server.SnapshotId, TerminalIds: listed };
  pruneShells(draft);
  if (draft.Layout.TerminalIds.length === 0) draft.Open = false;
  if (draft.Layout.ActiveTerminalId !== previousId) holdFocus(draft);
  const added: ITerminalShell[] = [];
  for (const id of draft.Layout.TerminalIds) {
    if (draft.Shells[id] !== undefined) continue;
    const { cwd, worktreePath } = summaries.get(id)!;
    added.push(
      yield* addShell(draft, id, {
        Cwd: cwd,
        WorktreePath: worktreePath,
        ProjectRoot: launch.ProjectRoot,
        Adopted: true,
      }),
    );
  }
  yield* remember(draft);
  return added;
}

export const followServerTerminals = action(function* followServerTerminals(
  draft: ITerminal,
): ActionGenerator {
  if (!(yield* select(isThreadSelected, draft))) return;
  yield* recall(draft);
  const added = yield* reconcile(draft);
  if (!draft.Open) return;
  const look = yield* select(terminalLook, draft);
  for (const shell of added) yield* attachShell(shell, look);
});

/**
 * The ids of the shells in the thread's drawer and tabs, those its tabs are named after, and those
 * being ended, since a close would end a new shell that took the id.
 */
function* heldTerminalIds(draft: IThreadPart): SelectorGenerator<string[]> {
  const session = (yield* getData(draft, "Selection"))?.ThreadSessions[draft.ThreadId];
  const tabs = yield* terminalTabs(draft);
  return [
    ...(session?.Terminal.Layout.TerminalIds ?? []),
    ...(yield* closingIds(draft)),
    ...tabs.flatMap((tab) => [tab.Id, ...tab.Panel.Layout.TerminalIds]),
  ];
}

/** An id no shell has. Until the server lists its shells, one it holds could have any short id. */
function* freshTerminalId(draft: IThreadPart): ActionGenerator<string> {
  const held = yield* select(heldTerminalIds, draft);
  const server = (yield* getData(draft, "Replica"))?.Terminals ?? null;
  if (server === null) return nextTerminalId(held, yield* generateGuid());
  const listed = server.List.filter((row) => row.threadId === draft.ThreadId);
  return nextTerminalId([...held, ...listed.map((row) => row.terminalId)]);
}

/** A tab's shells as this device left them. The tab attaches them once it's on screen. */
export function* terminalTab(
  draft: IThreadPart,
  layout: ITerminalLayout,
  launches: Record<string, ITerminalLaunch>,
): ActionGenerator<ITerminal> {
  const { EnvironmentId, ThreadId } = draft;
  const tab = yield* entity<ITerminal>({
    ...getDefaultTerminal(EnvironmentId, ThreadId),
    InPanel: true,
    Layout: normalizeLayout(layout),
  });
  for (const id of tab.Layout.TerminalIds) yield* addShell(tab, id, launches[id]!);
  return tab;
}

/** A right panel tab with a new shell, or null while the thread's project isn't loaded. */
export function* newTerminalTab(draft: IThreadPart): ActionGenerator<ITerminalSurface | null> {
  const launch = yield* select(terminalLaunch, draft);
  if (launch === null) return null;
  const id = yield* freshTerminalId(draft);
  const layout = placeTerminal(EMPTY_TERMINAL_LAYOUT, id, "new");
  return { Kind: "terminal", Id: id, Panel: yield* terminalTab(draft, layout, { [id]: launch }) };
}

function* tabOnScreen(draft: ITerminal): SelectorGenerator<boolean> {
  const session = (yield* getData(draft, "Selection"))?.ThreadSessions[draft.ThreadId];
  if (session === undefined || !(yield* isThreadSelected(draft))) return false;
  return terminalOf(session.Panels.Right)?.$Id === draft.$Id;
}

/** Attaches a tab's shells while it's on screen, and detaches them once it isn't. */
export const settleTerminalTab = action(function* settleTerminalTab(
  draft: ITerminal,
  focus: boolean,
): ActionGenerator {
  const shown = yield* select(tabOnScreen, draft);
  if (shown !== draft.Open) {
    draft.Open = shown;
    if (shown) yield* attachAll(draft, null);
    else yield* detachAll(draft);
  }
  if (shown && focus) yield* activateShell(draft, draft.Layout.ActiveTerminalId, true);
});

/** Attaches a tab's shells again after `detachTerminal`. */
export const reattachTerminalTab = action(function* reattachTerminalTab(
  draft: ITerminal,
): ActionGenerator {
  if (draft.Open) yield* attachAll(draft, null);
});

/** Puts back the drawer this device left, and reattaches it if it was open. */
export const restoreTerminal = action(function* restoreTerminal(draft: ITerminal): ActionGenerator {
  yield* recall(draft);
  if (!(yield* select(isThreadSelected, draft))) return;
  yield* reconcile(draft);
  if (draft.Open) yield* attachAll(draft, null);
});

export const openTerminal = action(function* openTerminal(draft: ITerminal): ActionGenerator {
  yield* recall(draft);
  yield* reconcile(draft);
  draft.Open = true;
  delete draft.Error;
  if (draft.Layout.TerminalIds.length === 0) {
    const launch = yield* select(terminalLaunch, draft);
    if (launch === null) {
      draft.Error = "This thread's project isn't loaded yet.";
      return;
    }
    const terminalId = yield* freshTerminalId(draft);
    draft.Layout = placeTerminal(draft.Layout, terminalId, "new");
    yield* addShell(draft, terminalId, launch);
  }
  yield* attachAll(draft, draft.Layout.ActiveTerminalId);
  yield* remember(draft);
});

/** Hides the drawer. Its shells keep running on the server, and an open reattaches them. */
export const closeTerminal = action(function* closeTerminal(draft: ITerminal): ActionGenerator {
  draft.Open = false;
  delete draft.Error;
  yield* detachAll(draft);
  yield* remember(draft);
});

export const detachTerminal = action(function* detachTerminal(draft: ITerminal): ActionGenerator {
  yield* detachAll(draft);
});

export const toggleTerminal = action(function* toggleTerminal(draft: ITerminal): ActionGenerator {
  if (draft.Open) yield* closeTerminal(draft);
  else yield* openTerminal(draft);
});

/** A new tab, or with a direction a split beside the active shell, starting where the thread runs. */
export const addTerminal = action(function* addTerminal(
  draft: ITerminal,
  split: ISplitDirection | null,
): ActionGenerator {
  delete draft.Error;
  const launch = yield* select(terminalLaunch, draft);
  if (launch === null) {
    draft.Error = "This thread's project isn't loaded yet.";
    return;
  }
  const terminalId = yield* freshTerminalId(draft);
  const layout = placeTerminal(
    draft.Layout,
    terminalId,
    split === null ? "new" : "split",
    split ?? "horizontal",
  );
  if (!layout.TerminalIds.includes(terminalId)) return;
  draft.Layout = layout;
  draft.Open = true;
  const shell = yield* addShell(draft, terminalId, launch);
  shell.FocusOnMount = true;
  yield* attachShell(shell, yield* select(terminalLook, draft));
  yield* remember(draft);
});

/** `focus` moves the keyboard there too, which on a phone opens it. */
export const activateShell = action(function* activateShell(
  draft: ITerminal,
  terminalId: string,
  focus: boolean,
): ActionGenerator {
  const target = draft.Shells[terminalId];
  if (target === undefined) return;
  const layout = activateTerminal(draft.Layout, terminalId);
  if (focus) {
    // A tab in another group mounts only once this lands, and takes focus as it does.
    for (const shell of Object.values(draft.Shells)) shell.FocusOnMount = shell === target;
    yield* resource(target, "Terminal/Session").focus();
  }
  if (
    layout.ActiveTerminalId === draft.Layout.ActiveTerminalId &&
    layout.ActiveGroupId === draft.Layout.ActiveGroupId
  )
    return;
  draft.Layout = layout;
  yield* remember(draft);
});

export const cycleShell = action(function* cycleShell(
  draft: ITerminal,
  direction: "previous" | "next",
): ActionGenerator {
  const terminalId = neighbourTerminal(draft.Layout, direction);
  if (terminalId !== null) yield* activateShell(draft, terminalId, true);
});

export const setTerminalHeight = action(function* setTerminalHeight(
  draft: ITerminal,
  height: number,
): ActionGenerator {
  if (!Number.isFinite(height) || height <= 0 || height === draft.Height) return;
  draft.Height = Math.round(height);
  yield* remember(draft);
});

// Follows closeTerminalSession in apps/web/src/components/terminal/useThreadTerminalActions.ts.
/** Closes a shell's tab at once, and has the thread's drawer end it on the server. */
export const endShell = action(function* endShell(draft: ITerminalShell): ActionGenerator {
  yield* publishToNearest(draft, "Terminal/ShellEnded", { TerminalId: draft.TerminalId });
});

/** Ends a shell and deletes its history. One the server won't end gets its tab back. */
export const closeShell = action(function* closeShell(
  draft: ITerminal,
  terminalId: string,
): OpenGenerator {
  (yield* closing(draft)).Ids.push(terminalId);
  const [failure] = yield* attempt(
    open(
      closeTerminalEffect({
        EnvironmentId: draft.EnvironmentId,
        ThreadId: draft.ThreadId,
        TerminalId: terminalId,
      }),
    ),
    ServerError,
  );
  const held = yield* closing(draft);
  held.Ids = held.Ids.filter((id) => id !== terminalId);
  if (!failure) return;
  yield* toastFailure("Unable to close terminal", failure);
  if (draft.Observed !== undefined)
    draft.Observed.TerminalIds = draft.Observed.TerminalIds.filter((id) => id !== terminalId);
  yield* handOff(followServerTerminals(draft));
});

/**
 * Starts an exited shell again in the same tab, or retries a failed attach. One this client opened
 * starts where the thread runs now, as a new one does.
 */
export const restartShell = action(function* restartShell(draft: ITerminalShell): ActionGenerator {
  delete draft.Error;
  const launch = yield* select(terminalLaunch, draft);
  if (draft.Launch.Adopted === true) delete draft.Launch.Adopted;
  else if (launch !== null) draft.Launch = launch;
  draft.FocusOnMount = true;
  yield* detachShell(draft);
  yield* attachShell(draft, yield* select(terminalLook, draft));
});

export const TerminalReceiver = receiver("TerminalReceiver", {
  *"Terminal/ShellEnded"(draft: ITerminal, { TerminalId }) {
    yield* publishToNearest(draft, "Terminal/ShellLeft", { ThreadId: draft.ThreadId, TerminalId });
    draft.Layout = removeTerminal(draft.Layout, TerminalId);
    delete draft.Shells[TerminalId];
    if (draft.Layout.TerminalIds.length === 0) draft.Open = false;
    holdFocus(draft);
    if (draft.Open && (yield* select(isThreadSelected, draft)) && !(yield* typingElsewhereEffect()))
      yield* activateShell(draft, draft.Layout.ActiveTerminalId, true);
    yield* remember(draft, true);
  },
});

export const Session = action(function* Session(
  draft: ITerminalShell,
  message: ResourceDeliveryOf<"Terminal/Session">,
) {
  if (isEnded(message)) return;
  draft.Status = message.Status;
  if (message.Error === null) delete draft.Error;
  else draft.Error = message.Error;
});

named("Terminal", { Session });

/** The shell a script can share, or null while the server hasn't said which are busy. */
function* idleShell(draft: ITerminal): SelectorGenerator<string | null> {
  const listed = yield* listedShells(draft);
  if (listed === null) return null;
  const busy = listed.filter((held) => held.hasRunningSubprocess).map((held) => held.terminalId);
  return reusableShell(draft.Layout.TerminalIds, draft.Layout.ActiveTerminalId, busy);
}

/**
 * Runs a script in an idle shell, or in a new tab, then shows it with the keyboard there. Answers
 * why it couldn't, or null.
 */
export const runInTerminal = action(function* runInTerminal(
  draft: ITerminal,
  command: string,
  stopOnSettle: boolean,
  keepInHistory = false,
): OpenGenerator<string | null> {
  const launch = yield* select(terminalLaunch, draft);
  if (launch === null) return "This thread's project isn't loaded yet.";
  yield* recall(draft);
  const added = yield* reconcile(draft);
  if (draft.Open) {
    const look = yield* select(terminalLook, draft);
    for (const shell of added) yield* attachShell(shell, look);
  }
  const reused = stopOnSettle ? null : yield* select(idleShell, draft);
  const previousId = draft.Layout.ActiveTerminalId;
  const terminalId = reused ?? (yield* freshTerminalId(draft));
  if (reused === null) {
    // Held before the server lists it, which would adopt it as another client's.
    draft.Layout = placeTerminal(draft.Layout, terminalId, "new");
    yield* addShell(draft, terminalId, launch);
  }
  const [failure] = yield* attempt(
    open(
      runScriptEffect({
        EnvironmentId: draft.EnvironmentId,
        ThreadId: draft.ThreadId,
        TerminalId: terminalId,
        Cwd: launch.Cwd,
        WorktreePath: launch.WorktreePath,
        ProjectRoot: launch.ProjectRoot,
        Command: command,
        NewShell: reused === null,
        StopOnSettle: stopOnSettle,
        KeepInHistory: keepInHistory,
      }),
    ),
    ServerError,
  );
  if (failure) {
    if (reused === null) {
      draft.Layout = activateTerminal(removeTerminal(draft.Layout, terminalId), previousId);
      delete draft.Shells[terminalId];
    }
    return failure.message;
  }
  const shell = draft.Shells[terminalId];
  if (shell === undefined) return null;
  shell.Launch = launch;
  delete shell.Error;
  draft.Layout = activateTerminal(draft.Layout, terminalId);
  if (!(yield* select(isThreadSelected, draft))) {
    draft.Open = true;
    yield* remember(draft);
    return null;
  }
  yield* openTerminal(draft);
  yield* resource(shell, "Terminal/Session").focus();
  return null;
});

/** Named after what it runs, as the server reports it. */
export function* shellLabel(draft: ITerminalShell): SelectorGenerator<string> {
  const listed = (yield* getData(draft, "Replica"))?.Terminals?.List.find(
    (held) => held.threadId === draft.ThreadId && held.terminalId === draft.TerminalId,
  );
  return resolveTerminalSessionLabel(draft.TerminalId, listed);
}

/** Each terminal tab's shell names by `surfaceId`, its active one first, which names the tab. */
export function* terminalTabLabels(
  draft: IThreadPart,
): SelectorGenerator<Record<string, string[]>> {
  const labels: Record<string, string[]> = {};
  for (const tab of yield* terminalTabs(draft)) {
    const { ActiveTerminalId: activeId, TerminalIds: ids } = tab.Panel.Layout;
    const names: string[] = [];
    for (const id of [activeId, ...ids.filter((held) => held !== activeId)]) {
      const shell = tab.Panel.Shells[id];
      if (shell !== undefined) names.push(yield* shellLabel(shell));
    }
    labels[surfaceId(tab)] = names;
  }
  return labels;
}

export const TerminalShell = createProvider<ITerminalShell>("TerminalShell");

export default createProvider<ITerminal>("Terminal");
