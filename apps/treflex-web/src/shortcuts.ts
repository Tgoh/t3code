import type { KeybindingCommand } from "@t3tools/contracts";
import type { Dispatcher } from "treflex-solid";

import { copyText } from "./clipboard";
import type { IPanelShortcuts } from "./Environment";
import {
  closeIssueTabs,
  type IIssuesPage,
  maximizeIssuesPanel,
  shownIssue,
  toggleIssuesPanel,
} from "./IssuesPage";
import type { IOverlayStack } from "./overlays";
import { commandScriptId } from "./projectScripts";
import { changeRequestTerms } from "./pullRequestLook";
import {
  closePulls,
  type IPullsPage,
  maximizePulls,
  pullOf,
  togglePulls,
} from "./PullRequestsPage";
import { DIFF_SURFACE } from "./RightPanel";
import { addTerminal, cycleShell, toggleTerminal } from "./Terminal";
import { toastManager } from "./ui/toastStore";
import {
  closeSurfaces,
  cycleTerminalTab,
  hideRightPanel,
  openDiff,
  openTerminalTab,
  runScript,
  toggleBrowser,
  toggleDetails,
  toggleMaximized,
  toggleRightPanel,
} from "./ThreadSession";

export const OPEN_SURFACE_MENU_EVENT = "treflex:open-surface-menu";
export const CLOSE_SELECTED_TABS_EVENT = "treflex:close-selected-tabs";
export const CLOSE_TERMINAL_EVENT = "treflex:close-terminal";
/** Its detail is a `preview.` command for the browser tab on screen. */
export const BROWSER_COMMAND_EVENT = "treflex:browser-command";
export const LINK_PULL_REQUEST_EVENT = "treflex:link-pull-request";
/** Its detail is a `thread.` command for the conversation with focus, a side pane's included. */
export const CONVERSATION_COMMAND_EVENT = "treflex:conversation-command";

/** Asks what's on screen, which alone knows its menu, selection, dialog, page or place, and says whether it did. */
const askScreen = (event: string, detail?: string): boolean =>
  !window.dispatchEvent(new CustomEvent(event, { cancelable: true, detail }));

export const runConversationCommand = (command: KeybindingCommand): boolean =>
  askScreen(CONVERSATION_COMMAND_EVENT, command);

export type ITerminalOwner = "drawer" | "right-panel";

// Follows getTerminalFocusOwner in apps/web/src/lib/terminalFocus.ts.
/** The terminal an event came from, or null for one from anywhere else. */
export function terminalOwner(target: EventTarget | null): ITerminalOwner | null {
  if (!(target instanceof Element)) return null;
  const held = target.closest<HTMLElement>("[data-terminal-owner]")?.dataset["terminalOwner"];
  return held === "drawer" || held === "right-panel" ? held : null;
}

// Follows isBrowserSurfaceFocused in apps/web/src/lib/previewFocus.ts.
/** Whether an event came from the right panel while it shows a browser tab, the tab strip included. */
export const inBrowserPanel = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest("aside")?.querySelector("[data-preview-view]") != null;

/** The commands that change the palette's own view, so they also run while it's open. */
const PALETTE_COMMANDS: ReadonlySet<KeybindingCommand> = new Set([
  "commandPalette.toggle",
  "filePicker.toggle",
  "projectSearch.toggle",
]);

/** A handler for plain keys while something on screen takes them, as the surface launcher does. */
export type ILetterKeys = (event: KeyboardEvent) => boolean;

/**
 * The one keydown handler for the app: Escape closes what's on top, a bound shortcut runs its
 * command unless a dialog or the palette holds the screen, and plain keys go to whatever on
 * screen takes them while nothing is open over it, else to the composer.
 */
export function createKeyDispatcher(input: {
  overlays: IOverlayStack;
  paletteOpen: () => boolean;
  resolve: (event: KeyboardEvent) => KeybindingCommand | null;
  run: (command: KeybindingCommand, event: KeyboardEvent) => boolean;
  /** Closes a sheet, or leaves a page, once nothing is open over it, and says whether it did. */
  closeSurface: (event: KeyboardEvent) => boolean;
  /** Types the key into the composer, and says whether it did. */
  typeIntoComposer: (event: KeyboardEvent) => boolean;
}) {
  let letters: ILetterKeys | null = null;
  const handled = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  return {
    takeLetters: (handler: ILetterKeys) => {
      letters = handler;
      return () => {
        if (letters === handler) letters = null;
      };
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        if (event.isComposing) return;
        if (input.overlays.escape() || input.closeSurface(event)) handled(event);
        return;
      }
      const command = input.resolve(event);
      // A held shortcut runs once, but its repeats still mustn't reach the browser (Ctrl+R reloads).
      if (event.repeat) {
        if (command !== null) event.preventDefault();
        return;
      }
      if (command !== null) {
        if (input.paletteOpen() ? !PALETTE_COMMANDS.has(command) : input.overlays.modal()) {
          // Ctrl+S would open the browser's save dialog.
          if (command === "composer.stash") event.preventDefault();
          return;
        }
        if (input.run(command, event)) handled(event);
        return;
      }
      if (input.overlays.open() || input.paletteOpen()) return;
      if (letters?.(event) === true || input.typeIntoComposer(event)) handled(event);
    },
  };
}

/** Runs a command that acts on the right panel's terminal while that terminal has focus. */
function runTabShortcut(
  command: KeybindingCommand,
  session: IPanelShortcuts["SessionId"],
  tab: NonNullable<IPanelShortcuts["TerminalTabId"]>,
  dispatch: Dispatcher,
): boolean {
  switch (command) {
    case "terminal.split":
      void dispatch(addTerminal, tab, "horizontal");
      return true;
    case "terminal.splitVertical":
      void dispatch(addTerminal, tab, "vertical");
      return true;
    case "terminal.new":
      void dispatch(openTerminalTab, session);
      return true;
    case "terminal.close":
      askScreen(CLOSE_TERMINAL_EVENT, tab);
      return true;
    case "terminal.previous":
    case "terminal.next":
      void dispatch(cycleTerminalTab, session, command === "terminal.next" ? "next" : "previous");
      return true;
    default:
      return false;
  }
}

async function copyLink(url: string, term: string): Promise<void> {
  if (await copyText(url))
    toastManager.add({
      type: "success",
      title: `${term.charAt(0).toUpperCase()}${term.slice(1)} link copied`,
      description: url,
    });
  else
    toastManager.add({
      type: "error",
      title: `Failed to copy ${term} link`,
      description: "Clipboard API unavailable.",
    });
}

/** Runs a command that acts on the pull request beside the Pull requests page's list. */
export function runPullsShortcut(
  command: KeybindingCommand,
  page: IPullsPage | null,
  dispatch: Dispatcher,
): boolean {
  const front = page?.Panel.FrontId ?? null;
  if (page === null || front === null) return false;
  switch (command) {
    case "rightPanel.close":
      if (!page.Panel.Open) return false;
      if (!askScreen(CLOSE_SELECTED_TABS_EVENT)) void dispatch(closePulls, page.$Id, [front]);
      return true;
    case "rightPanel.toggle":
      void dispatch(togglePulls, page.$Id);
      return true;
    case "rightPanel.toggleMaximized":
      void dispatch(maximizePulls, page.$Id);
      return true;
    case "thread.copyReference": {
      const shown = pullOf(page);
      const url = shown?.Detail?.url ?? shown?.Url ?? null;
      if (!page.Panel.Open || url === null) return false;
      void copyLink(url, changeRequestTerms(url).singular);
      return true;
    }
    default:
      return false;
  }
}

/** Runs a command that acts on the tabs beside the Issues page's list. */
export function runIssuesPanelShortcut(
  command: KeybindingCommand,
  page: IIssuesPage | null,
  dispatch: Dispatcher,
): boolean {
  if (page === null || page.Panel.FrontId === null) return false;
  switch (command) {
    case "rightPanel.toggle":
      void dispatch(toggleIssuesPanel, page);
      return true;
    case "rightPanel.toggleMaximized":
      void dispatch(maximizeIssuesPanel, page);
      return true;
    case "rightPanel.close":
      if (!page.Panel.Open) return false;
      if (!askScreen(CLOSE_SELECTED_TABS_EVENT))
        void dispatch(closeIssueTabs, page, [page.Panel.FrontId]);
      return true;
    case "thread.copyReference": {
      const issue = shownIssue(page);
      const url = issue?.Detail?.url ?? issue?.Url ?? null;
      if (!page.Panel.Open || url === null) return false;
      void copyLink(url, "issue");
      return true;
    }
    default:
      return false;
  }
}

export function runPanelShortcut(
  command: KeybindingCommand,
  panels: IPanelShortcuts | null,
  dispatch: Dispatcher,
  owner: ITerminalOwner | null = null,
): boolean {
  if (panels === null) return false;
  const session = panels.SessionId;
  const tab = owner === "right-panel" ? panels.TerminalTabId : null;
  if (tab !== null && runTabShortcut(command, session, tab, dispatch)) return true;
  switch (command) {
    case "threadPanel.toggle":
      if (!panels.Details) return false;
      void dispatch(toggleDetails, session);
      return true;
    case "terminal.toggle":
      if (!panels.Terminal) return false;
      void dispatch(toggleTerminal, panels.TerminalEntityId);
      return true;
    case "terminal.split":
    case "terminal.splitVertical":
    case "terminal.new":
      if (panels.ActiveShellId === null) return false;
      void dispatch(
        addTerminal,
        panels.TerminalEntityId,
        command === "terminal.new"
          ? null
          : command === "terminal.split"
            ? "horizontal"
            : "vertical",
      );
      return true;
    case "terminal.close":
      return (
        panels.ActiveShellId !== null && askScreen(CLOSE_TERMINAL_EVENT, panels.TerminalEntityId)
      );
    case "terminal.previous":
    case "terminal.next":
      if (panels.ActiveShellId === null) return false;
      void dispatch(
        cycleShell,
        panels.TerminalEntityId,
        command === "terminal.next" ? "next" : "previous",
      );
      return true;
    case "rightPanel.toggle":
      void dispatch(toggleRightPanel, session);
      return true;
    case "rightPanel.toggleMaximized":
      void dispatch(toggleMaximized, session);
      return true;
    case "rightPanel.new":
      return askScreen(OPEN_SURFACE_MENU_EVENT);
    case "rightPanel.close":
      if (panels.ShownSurfaceId === null) return false;
      if (!askScreen(CLOSE_SELECTED_TABS_EVENT))
        void dispatch(closeSurfaces, session, [panels.ShownSurfaceId]);
      return true;
    case "diff.toggle":
      if (panels.ShownSurfaceId === DIFF_SURFACE) void dispatch(hideRightPanel, session);
      else if (panels.Diff) void dispatch(openDiff, session, null, null);
      else return false;
      return true;
    case "preview.toggle":
      if (panels.BrowserTabId === null && !panels.Browser) return false;
      void dispatch(toggleBrowser, session);
      return true;
    case "preview.refresh":
    case "preview.focusUrl":
    case "preview.zoomIn":
    case "preview.zoomOut":
    case "preview.resetZoom":
    case "preview.find":
      return panels.BrowserTabId !== null && askScreen(BROWSER_COMMAND_EVENT, command);
    default: {
      const scriptId = commandScriptId(command);
      const script = panels.Scripts.find((held) => held.id === scriptId);
      if (script === undefined) return false;
      void dispatch(runScript, session, script);
      return true;
    }
  }
}
