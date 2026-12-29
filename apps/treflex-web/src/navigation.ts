import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { type Accessor, createContext, flush, useContext } from "solid-js";

import type { IShortcutContext } from "./keybindings";
import type { ILetterKeys } from "./shortcuts";
import type { IResultFind } from "./threadSearch";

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
   * `searchQuery` is the palette query that picked it. With `find`, find in thread opens on the
   * match and takes the caret instead, in every layout.
   */
  goToThread: (threadId: string, searchQuery?: string, find?: IResultFind) => void;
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

const SETTING_PULSE = "settings-search-target-pulse";

/** Finds a setting's row, opening the fold it's in. */
function findSetting(id: string): HTMLElement | null {
  const find = () => document.querySelector<HTMLElement>(`[data-setting-id="${id}"]`);
  const row = find();
  if (row !== null) return row;
  const fold = document.querySelector<HTMLElement>(`[data-setting-fold~="${id}"]`);
  if (fold === null || fold.ariaExpanded === "true") return null;
  fold.click();
  flush();
  return find();
}

/** How long a shown row is kept in view while the rest of its page loads around it. */
const SETTLE_MS = 3_000;

let stopFollowing = () => {};

/**
 * Brings a row of the open settings page into view and marks it. A page that's still loading is
 * followed, since it can add the row, replace it or push it away, until the person does something.
 */
export function scrollToSetting(id: string): void {
  stopFollowing();
  const page = document.querySelector("[data-settings-page-scroll]");
  if (page === null) return;
  const following = new AbortController();
  const stop = () => following.abort();
  let shown: HTMLElement | null = null;
  const follow = () => {
    const row = findSetting(id);
    if (row === null) return;
    if (row === shown) return;
    if (shown === null) setTimeout(stop, SETTLE_MS);
    shown = row;
    scrollToRow(row);
    markSetting(row);
  };
  const added = new MutationObserver(follow);
  added.observe(page, { childList: true, subtree: true });
  const resized = new ResizeObserver(() => {
    if (shown?.isConnected) scrollToRow(shown);
  });
  if (page.firstElementChild !== null) resized.observe(page.firstElementChild);
  following.signal.addEventListener("abort", () => {
    added.disconnect();
    resized.disconnect();
  });
  for (const event of ["pointerdown", "keydown", "wheel"])
    document.addEventListener(event, stop, {
      capture: true,
      passive: true,
      signal: following.signal,
    });
  stopFollowing = stop;
  follow();
}

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// These two follow scrollAndFocusSettingsTarget in settingsLayout.tsx.
function scrollToRow(row: HTMLElement): void {
  row.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: row.offsetHeight > window.innerHeight / 2 ? "start" : "center",
  });
}

function markSetting(row: HTMLElement): void {
  row.tabIndex = -1;
  row.focus({ preventScroll: true });
  row.classList.remove(SETTING_PULSE);
  if (prefersReducedMotion()) return;
  // Restarts the animation when the row already had the class.
  void row.offsetWidth;
  row.classList.add(SETTING_PULSE);
  row.addEventListener("blur", () => row.classList.remove(SETTING_PULSE), { once: true });
}

export const COMPOSER_SELECTOR = "main .composer-lane [data-composer-editor]";
export const SEARCH_SELECTOR = "[data-sidebar] input[type=search]";
export const FIND_SELECTOR = "main [data-thread-find]";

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
