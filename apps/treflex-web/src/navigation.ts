import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { type Accessor, createContext, useContext } from "solid-js";

import type { IShortcutContext } from "./keybindings";
import type { ILetterKeys } from "./shortcuts";

export type IPaletteView =
  | "root"
  | "new-thread-in"
  | "change-theme"
  | "add-project"
  | "files"
  | "contents";

export interface INavigation {
  keybindings: Accessor<ResolvedKeybindingsConfig>;
  /** The command's shortcut label, or null when nothing binds it. */
  shortcut: (command: KeybindingCommand, context?: Partial<IShortcutContext>) => string | null;
  palette: Accessor<IPaletteView | null>;
  setPalette: (view: IPaletteView | null) => void;
  /**
   * Selects a thread and, outside the sheet layout, puts the caret in its composer.
   * `searchQuery` is the palette query that picked it.
   */
  goToThread: (threadId: string, searchQuery?: string) => void;
  focusComposer: () => void;
  focusSearch: () => void;
  /** Starts renaming the selected thread in the sidebar, and says whether there was one. */
  renameThread: () => boolean;
  /** Hands plain keys to a handler until the returned release, while nothing is open over it. */
  takeLetters: (handler: ILetterKeys) => () => void;
  /** The command a key press runs where it was pressed, or null. */
  command: (event: KeyboardEvent) => KeybindingCommand | null;
  /** Adds a message box to those on screen until the returned release. */
  addComposer: (composer: IComposerCommands) => () => void;
}

/** What a message box on screen tells the app's shortcuts, and runs for them. */
export interface IComposerCommands {
  /** Whether it takes the shortcuts now, of the thread's box and its side pane's. */
  owns: () => boolean;
  /** The identifiers it adds to a shortcut's `when` rule. */
  context: () => {
    composerEmpty: boolean;
    composerRequiresModifier: boolean;
    modelPickerOpen: boolean;
    turnRunning: boolean;
  };
  /** Runs a command, and says whether it was one it could run. */
  run: (command: KeybindingCommand, event: KeyboardEvent) => boolean;
}

export const NavigationContext = createContext<INavigation>({
  keybindings: () => DEFAULT_RESOLVED_KEYBINDINGS,
  shortcut: () => null,
  palette: () => null,
  setPalette: () => {},
  goToThread: () => {},
  focusComposer: () => {},
  focusSearch: () => {},
  renameThread: () => false,
  takeLetters: () => () => {},
  command: () => null,
  addComposer: () => () => {},
});

export const useNavigation = () => useContext(NavigationContext);

let awaitedSetting: string | null = null;

/** Whether a search went to this setting before its page had loaded it; answers true once. */
export function takeAwaitedSetting(id: string): boolean {
  if (awaitedSetting !== id) return false;
  awaitedSetting = null;
  return true;
}

/** Brings a row of the open settings page into view, opening the fold it's in. */
export function scrollToSetting(id: string): void {
  awaitedSetting = null;
  const row = document.querySelector(`[data-setting-id="${id}"]`);
  if (row !== null) {
    row.scrollIntoView({ block: "center" });
    return;
  }
  const fold = document.querySelector<HTMLElement>(`[data-setting-fold~="${id}"]`);
  if (fold === null) {
    awaitedSetting = id;
    return;
  }
  fold.click();
  fold.scrollIntoView({ block: "center" });
}

export const COMPOSER_SELECTOR = "main .composer-lane [data-composer-editor]";
export const SEARCH_SELECTOR = "[data-sidebar] input[type=search]";

/** Asks the app to open this thread. */
export const OPEN_THREAD_EVENT = "treflex:open-thread";

/** Asks the app to open a settings page at one of its settings. */
export const OPEN_SETTING_EVENT = "treflex:open-setting";
export interface ISettingPlace {
  Page: string;
  SettingId: string;
}

/** Asks the sidebar to start renaming this thread's row. */
export const RENAME_THREAD_EVENT = "treflex:rename-thread";

/** Asks the sidebar to confirm unpinning this thread. */
export const CONFIRM_UNPIN_EVENT = "treflex:confirm-unpin";
