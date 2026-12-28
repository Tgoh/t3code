export type ISurfaceKind =
  | "browser"
  | "terminal"
  | "files"
  | "diff"
  | "pullRequest"
  | "pullRequests"
  | "device"
  | "subagents"
  | "sideChat";

export interface ISurfaceAction {
  Kind: ISurfaceKind;
  Label: string;
  Shortcut: string;
  /** Null when the surface can open now. */
  Unavailable: string | null;
}

const NOT_HERE_YET = "Not in this client yet.";

/** Follows RightPanelEmptyState in apps/web/src/components/RightPanelTabs.tsx. */
export function surfaceActions(input: {
  BrowserAvailable: boolean;
  TerminalAvailable: boolean;
  FilesAvailable: boolean;
  DiffAvailable: boolean;
  PullRequestAvailable: boolean;
  PullRequestsLinked: boolean;
  SubagentsAvailable: boolean;
  SideChatAvailable: boolean;
}): ISurfaceAction[] {
  return [
    {
      Kind: "browser",
      Label: "Browser",
      Shortcut: "B",
      Unavailable: input.BrowserAvailable ? null : "Only available in the desktop app.",
    },
    {
      Kind: "terminal",
      Label: "Terminal",
      Shortcut: "T",
      Unavailable: input.TerminalAvailable ? null : "Available when a project is open.",
    },
    {
      Kind: "files",
      Label: "Files",
      Shortcut: "F",
      Unavailable: input.FilesAvailable ? null : "Available when a project is open.",
    },
    {
      Kind: "diff",
      Label: "Diff",
      Shortcut: "D",
      Unavailable: input.DiffAvailable ? null : "Available for Git repositories.",
    },
    {
      Kind: "pullRequest",
      Label: "Pull request",
      Shortcut: "P",
      Unavailable: input.PullRequestAvailable
        ? null
        : "This thread's branch has no pull request yet.",
    },
    {
      Kind: "pullRequests",
      Label: "Linked items",
      Shortcut: "L",
      Unavailable: input.PullRequestsLinked ? null : "This thread has no linked pull requests.",
    },
    { Kind: "device", Label: "Device", Shortcut: "M", Unavailable: NOT_HERE_YET },
    {
      Kind: "subagents",
      Label: "Subagents",
      Shortcut: "A",
      Unavailable: input.SubagentsAvailable ? null : "This thread has no subagents yet.",
    },
    {
      Kind: "sideChat",
      Label: "Side chat",
      Shortcut: "S",
      Unavailable: input.SideChatAvailable ? null : "Not available in a side chat or subagent.",
    },
  ];
}

const NEEDS_THREAD: ReadonlySet<ISurfaceKind> = new Set(["browser", "diff", "sideChat"]);

/** An unsent new thread's, which has only its project's files and the terminal to open. */
export const draftSurfaceActions = (
  input: Pick<Parameters<typeof surfaceActions>[0], "TerminalAvailable" | "FilesAvailable">,
): ISurfaceAction[] =>
  surfaceActions({
    BrowserAvailable: false,
    DiffAvailable: false,
    PullRequestAvailable: false,
    PullRequestsLinked: false,
    SubagentsAvailable: false,
    SideChatAvailable: false,
    ...input,
  }).map((action) =>
    NEEDS_THREAD.has(action.Kind)
      ? { ...action, Unavailable: "Available after the first message." }
      : action,
  );

/** Follows surfaceShortcutActionForKey and surfaceShortcutTargetsTypingContext in RightPanelTabs.tsx. */
export function shortcutAction(
  actions: readonly ISurfaceAction[],
  event: Pick<
    KeyboardEvent,
    "key" | "defaultPrevented" | "isComposing" | "metaKey" | "ctrlKey" | "altKey"
  >,
  target: { closest(selectors: string): unknown } | null,
): ISurfaceAction | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (
    target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !=
    null
  )
    return null;
  const key = event.key.toLowerCase();
  return (
    actions.find(
      (action) => action.Unavailable === null && action.Shortcut.toLowerCase() === key,
    ) ?? null
  );
}
