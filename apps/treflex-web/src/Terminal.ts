import { nextTerminalId } from "@t3tools/shared/terminalLabels";
import {
  attempt,
  closeResource,
  entity,
  getData,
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
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import { checkout, type IThreadPart } from "./checkout";
import { type IColorScheme, resolveScheme } from "./colorScheme";
import { closeTerminalEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import {
  DEFAULT_TERMINAL_HEIGHT,
  type IRememberedTerminal,
  type ITerminalLaunch,
  rememberedTerminalEffect,
  rememberTerminalEffect,
} from "./Infrastructure/terminalMemory";
import type { ITerminalStatus } from "./Infrastructure/terminalSession";
import {
  activateTerminal,
  EMPTY_TERMINAL_LAYOUT,
  type ISplitDirection,
  type ITerminalLayout,
  normalizeLayout,
  placeTerminal,
  removeTerminal,
} from "./terminalLayout";

declare module "treflex" {
  interface ResourceRegistry {
    "Terminal/Session": { type: "terminalSession" };
  }
  interface MessageRegistry {
    "Terminal/ShellEnded": { TerminalId: string };
  }
}

/** One shell in the drawer, a tab or a pane of a split. */
export interface ITerminalShell extends IThreadPart<ITerminalShell> {
  TerminalId: string;
  Launch: ITerminalLaunch;
  Error?: string;
  Status: ITerminalStatus | null;
  /** The emulator takes focus when it mounts, which a reattach doesn't want. */
  FocusOnMount: boolean;
}

export interface ITerminal extends IThreadPart<ITerminal> {
  readonly $Receiver?: ReceiverId<ITerminal>;
  Open: boolean;
  Height: number;
  Layout: ITerminalLayout;
  /** By terminal id, one for each id in the layout. */
  Shells: Record<string, ITerminalShell>;
  Error?: string;
}

export function getDefaultTerminal(
  environmentId: string,
  threadId: string,
): Omit<ITerminal, "$Id"> {
  return {
    $Receiver: TerminalReceiver.id,
    EnvironmentId: environmentId,
    ThreadId: threadId,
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

function* terminalScheme(draft: IThreadPart): SelectorGenerator<IColorScheme> {
  const selection = yield* getData(draft, "Selection");
  return selection === undefined
    ? "light"
    : resolveScheme(selection.Preferences.AppearanceMode, selection.SystemDark);
}

function* attachShell(shell: ITerminalShell, scheme: IColorScheme): ActionGenerator {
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
    },
  });
  yield* resource(shell, "Terminal/Session").setScheme(scheme);
}

function* attachAll(draft: ITerminal, focusId: string | null): ActionGenerator {
  const scheme = yield* select(terminalScheme, draft);
  for (const shell of Object.values(draft.Shells)) {
    shell.FocusOnMount = shell.TerminalId === focusId;
    yield* attachShell(shell, scheme);
  }
}

function* detachShell(shell: ITerminalShell): ActionGenerator {
  shell.Status = null;
  yield* closeResource(shell, "Terminal/Session");
}

function* remember(draft: ITerminal): ActionGenerator {
  const terminal: IRememberedTerminal | null =
    draft.Layout.TerminalIds.length === 0
      ? null
      : {
          Open: draft.Open,
          Height: draft.Height,
          Layout: draft.Layout,
          Launches: Object.fromEntries(
            Object.values(draft.Shells).map((shell) => [shell.TerminalId, shell.Launch]),
          ),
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

export const followColorScheme = action(function* followColorScheme(
  draft: ITerminal,
  scheme: IColorScheme,
): ActionGenerator {
  if (!draft.Open) return;
  for (const shell of Object.values(draft.Shells)) {
    yield* resource(shell, "Terminal/Session").setScheme(scheme);
  }
});

/** Puts back the drawer this device left, and reattaches it if it was open. */
export const restoreTerminal = action(function* restoreTerminal(draft: ITerminal): ActionGenerator {
  if (draft.Layout.TerminalIds.length === 0) {
    const held = yield* rememberedTerminalEffect({ ThreadId: draft.ThreadId });
    if (held === null) return;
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
  if (!draft.Open || !(yield* select(isThreadSelected, draft))) return;
  yield* attachAll(draft, null);
});

export const openTerminal = action(function* openTerminal(draft: ITerminal): ActionGenerator {
  draft.Open = true;
  delete draft.Error;
  if (draft.Layout.TerminalIds.length === 0) {
    const launch = yield* select(terminalLaunch, draft);
    if (launch === null) {
      draft.Error = "This thread's project isn't loaded yet.";
      return;
    }
    const terminalId = nextTerminalId([]);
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
  for (const shell of Object.values(draft.Shells)) yield* detachShell(shell);
  yield* remember(draft);
});

export const detachTerminal = action(function* detachTerminal(draft: ITerminal): ActionGenerator {
  for (const shell of Object.values(draft.Shells)) yield* detachShell(shell);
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
  const terminalId = nextTerminalId(draft.Layout.TerminalIds);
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
  yield* attachShell(shell, yield* select(terminalScheme, draft));
  yield* remember(draft);
});

export const activateShell = action(function* activateShell(
  draft: ITerminal,
  terminalId: string,
): ActionGenerator {
  const layout = activateTerminal(draft.Layout, terminalId);
  if (
    layout.ActiveTerminalId === draft.Layout.ActiveTerminalId &&
    layout.ActiveGroupId === draft.Layout.ActiveGroupId
  )
    return;
  draft.Layout = layout;
  yield* remember(draft);
});

export const setTerminalHeight = action(function* setTerminalHeight(
  draft: ITerminal,
  height: number,
): ActionGenerator {
  if (!Number.isFinite(height) || height <= 0 || height === draft.Height) return;
  draft.Height = Math.round(height);
  yield* remember(draft);
});

/** Ends a shell on the server and deletes its history; its tab goes once the server agrees. */
export const endShell = action(
  function* endShell(draft: ITerminalShell): OpenGenerator {
    delete draft.Error;
    const request = {
      EnvironmentId: draft.EnvironmentId,
      ThreadId: draft.ThreadId,
      TerminalId: draft.TerminalId,
    };
    const [failure] = yield* attempt(open(closeTerminalEffect(request)), ServerError);
    if (failure) {
      draft.Error = failure.message;
      return;
    }
    yield* publishToNearest(draft, "Terminal/ShellEnded", { TerminalId: draft.TerminalId });
  },
  { whileRunning: "ignore" },
);

/** Starts an exited shell again in the same tab, or retries a failed attach. */
export const restartShell = action(function* restartShell(draft: ITerminalShell): ActionGenerator {
  delete draft.Error;
  draft.FocusOnMount = true;
  yield* detachShell(draft);
  yield* attachShell(draft, yield* select(terminalScheme, draft));
});

export const TerminalReceiver = receiver("TerminalReceiver", {
  *"Terminal/ShellEnded"(draft: ITerminal, { TerminalId }) {
    draft.Layout = removeTerminal(draft.Layout, TerminalId);
    delete draft.Shells[TerminalId];
    if (draft.Layout.TerminalIds.length === 0) draft.Open = false;
    yield* remember(draft);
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

/** The shell a project script runs in: the active one, or the first a new drawer opens. */
export function scriptTerminalId(draft: ITerminal): string {
  return draft.Layout.ActiveTerminalId || nextTerminalId([]);
}

export const TerminalShell = createProvider<ITerminalShell>("TerminalShell");

export default createProvider<ITerminal>("Terminal");
