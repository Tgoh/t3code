import type { KeybindingCommand } from "@t3tools/contracts";
import type { Dispatcher } from "treflex-solid";

import type { IPanelShortcuts } from "./Environment";
import type { IOverlayStack } from "./overlays";
import { commandScriptId } from "./projectScripts";
import { DIFF_SURFACE } from "./RightPanel";
import { addTerminal, cycleShell, toggleTerminal } from "./Terminal";
import {
  closeSurfaces,
  hideRightPanel,
  openDiff,
  runScript,
  toggleDetails,
  toggleMaximized,
  toggleRightPanel,
} from "./ThreadSession";

export const OPEN_SURFACE_MENU_EVENT = "treflex:open-surface-menu";
export const CLOSE_SELECTED_TABS_EVENT = "treflex:close-selected-tabs";
export const CLOSE_TERMINAL_EVENT = "treflex:close-terminal";

/** Asks the tab strip or terminal on screen, which alone knows its menu, selection or dialog, and says whether it did. */
const askScreen = (event: string): boolean =>
  !window.dispatchEvent(new CustomEvent(event, { cancelable: true }));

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
  /** Closes a sheet once nothing is open over it, and says whether one was open. */
  closeSheet: () => boolean;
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
        if (input.overlays.escape() || input.closeSheet()) handled(event);
        return;
      }
      const command = input.resolve(event);
      // A held shortcut runs once, but its repeats still mustn't reach the browser (Ctrl+R reloads).
      if (event.repeat) {
        if (command !== null) event.preventDefault();
        return;
      }
      if (command !== null) {
        if (input.paletteOpen() ? command !== "commandPalette.toggle" : input.overlays.modal()) {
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

export function runPanelShortcut(
  command: KeybindingCommand,
  panels: IPanelShortcuts | null,
  dispatch: Dispatcher,
): boolean {
  if (panels === null || (panels.IsDraft && command !== "threadPanel.toggle")) return false;
  const session = panels.SessionId;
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
      return panels.ActiveShellId !== null && askScreen(CLOSE_TERMINAL_EVENT);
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
    default: {
      const scriptId = commandScriptId(command);
      const script = panels.Scripts.find((held) => held.id === scriptId);
      if (script === undefined) return false;
      void dispatch(runScript, session, script);
      return true;
    }
  }
}
