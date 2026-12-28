import type {
  KeybindingCommand,
  KeybindingShortcut,
  KeybindingWhenNode,
  ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import {
  createKeybindingShortcutMatcher,
  EVENT_CODE_SHORTCUT_KEYS,
  isMacPlatform,
  normalizeEventKey,
  shiftedBracketKey,
  type ShortcutEventLike,
} from "@t3tools/shared/keybindings";
import { getKeyboardLayoutMap } from "@t3tools/shared/keyboardLayout";

export interface IShortcutContext {
  terminalFocus: boolean;
  editableFocus: boolean;
  [key: string]: boolean;
}

const baseContext = (platform: string) => ({
  isWeb: true,
  isDesktop: false,
  isMac: isMacPlatform(platform),
});

function evaluateWhen(node: KeybindingWhenNode, context: Record<string, boolean>): boolean {
  switch (node.type) {
    case "identifier":
      if (node.name === "true") return true;
      if (node.name === "false") return false;
      return Object.hasOwn(context, node.name) && Boolean(context[node.name]);
    case "not":
      return !evaluateWhen(node.node, context);
    case "and":
      return evaluateWhen(node.left, context) && evaluateWhen(node.right, context);
    case "or":
      return evaluateWhen(node.left, context) || evaluateWhen(node.right, context);
  }
}

export function conflictKey(shortcut: KeybindingShortcut, platform: string): string {
  const useMetaForMod = isMacPlatform(platform);
  return [
    shortcut.key,
    shortcut.metaKey || (shortcut.modKey && useMetaForMod) ? "meta" : "",
    shortcut.ctrlKey || (shortcut.modKey && !useMetaForMod) ? "ctrl" : "",
    shortcut.shiftKey ? "shift" : "",
    shortcut.altKey ? "alt" : "",
  ].join("|");
}

const SHORTCUT_SYMBOL_KEYS: ReadonlySet<string> = new Set(Object.values(EVENT_CODE_SHORTCUT_KEYS));

// Follows resolveShortcutCommand and matchShortcutCommand in apps/web/src/keybindings.ts.
export function resolveShortcutCommand(
  event: ShortcutEventLike,
  keybindings: ResolvedKeybindingsConfig,
  context: IShortcutContext,
  platform: string,
): KeybindingCommand | null {
  const held = { ...baseContext(platform), ...context };
  const match = (allowDottedIFallback: boolean) => {
    const matcher = createKeybindingShortcutMatcher(
      event,
      platform,
      getKeyboardLayoutMap(),
      allowDottedIFallback,
    );
    // A typed symbol ranks first, then the bracket a Shift-typed brace stands for; the US position
    // is only a fallback (a JIS "[" key sits at BracketRight and must not resolve to "]").
    const typedKey = normalizeEventKey(event.key);
    const bracketKey = shiftedBracketKey(event);
    const typedSymbol = SHORTCUT_SYMBOL_KEYS.has(typedKey) || bracketKey ? typedKey : undefined;
    const rank = (index: number) => {
      const bound = keybindings[index]!.shortcut.key;
      return bound === typedSymbol ? 2 : bound === bracketKey ? 1 : 0;
    };
    const candidates = keybindings
      .flatMap((binding, index) => (matcher.keys.has(binding.shortcut.key) ? [index] : []))
      .sort((left, right) => rank(right) - rank(left) || right - left);
    for (const index of candidates) {
      const binding = keybindings[index]!;
      if (!matcher.matches(binding.shortcut)) continue;
      if (binding.whenAst !== undefined && !evaluateWhen(binding.whenAst, held)) continue;
      return binding.command;
    }
    return null;
  };
  return match(false) ?? (event.key.toLowerCase() === "i\u0307" ? match(true) : null);
}

// Follows effectiveShortcutsForCommand in apps/web/src/keybindings.ts: a shortcut a later rule
// claims for another command isn't this command's.
function shortcutForCommand(
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand,
  context: Partial<IShortcutContext>,
  platform: string,
): KeybindingShortcut | null {
  const held = {
    ...baseContext(platform),
    terminalFocus: false,
    editableFocus: false,
    ...context,
  };
  const claimed = new Set<string>();
  for (let index = keybindings.length - 1; index >= 0; index -= 1) {
    const binding = keybindings[index]!;
    if (binding.whenAst !== undefined && !evaluateWhen(binding.whenAst, held)) continue;
    const key = conflictKey(binding.shortcut, platform);
    if (claimed.has(key)) continue;
    claimed.add(key);
    if (binding.command === command) return binding.shortcut;
  }
  return null;
}

// Follows formatShortcutKeyLabel, formatShortcutKeyParts and formatShortcutLabel in
// apps/web/src/keybindings.ts.
function keyLabel(key: string): string {
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  if (key === "escape") return "Esc";
  if (key === "arrowup") return "Up";
  if (key === "arrowdown") return "Down";
  if (key === "arrowleft") return "Left";
  if (key === "arrowright") return "Right";
  if (key === "pageup") return "PageUp";
  if (key === "pagedown") return "PageDown";
  return key.slice(0, 1).toUpperCase() + key.slice(1);
}

export function formatShortcutKeyParts(
  shortcut: KeybindingShortcut,
  platform: string,
): readonly string[] {
  const mac = isMacPlatform(platform);
  const parts: string[] = [];
  if (shortcut.ctrlKey || (shortcut.modKey && !mac)) parts.push(mac ? "⌃" : "Ctrl");
  if (shortcut.altKey) parts.push(mac ? "⌥" : "Alt");
  if (shortcut.shiftKey) parts.push(mac ? "⇧" : "Shift");
  if (shortcut.metaKey || (shortcut.modKey && mac)) parts.push(mac ? "⌘" : "Meta");
  parts.push(keyLabel(shortcut.key));
  return parts;
}

export function formatShortcutLabel(shortcut: KeybindingShortcut, platform: string): string {
  const parts = formatShortcutKeyParts(shortcut, platform);
  return isMacPlatform(platform) ? parts.join("") : parts.join("+");
}

export function shortcutLabel(
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand,
  platform: string,
  context: Partial<IShortcutContext> = {},
): string | null {
  const shortcut = shortcutForCommand(keybindings, command, context, platform);
  return shortcut === null ? null : formatShortcutLabel(shortcut, platform);
}

const PLATFORM_WHEN_IDENTIFIERS = new Set(["isMac", "isDesktop", "isWeb"]);

/**
 * The focus or panel state the latest rule for a command that can apply here requires, so a
 * label can name a binding that only applies there. Platform identifiers keep their real values.
 * Follows shortcutContextForCommand in apps/web/src/keybindings.ts.
 */
export function shortcutContextForCommand(
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand,
  platform: string,
): Partial<IShortcutContext> {
  for (let index = keybindings.length - 1; index >= 0; index -= 1) {
    const rule = keybindings[index]!;
    if (rule.command !== command) continue;
    const context: Record<string, boolean> = {};
    const collect = (node: KeybindingWhenNode | undefined): void => {
      if (node?.type === "and") {
        collect(node.left);
        collect(node.right);
      } else if (node?.type === "or") {
        collect(node.left);
      } else if (node?.type === "identifier" && !PLATFORM_WHEN_IDENTIFIERS.has(node.name)) {
        context[node.name] ??= true;
      }
    };
    collect(rule.whenAst);
    // Skips rules disabled with `false`, written for another platform, or shadowed there.
    if (shortcutForCommand(keybindings, command, context, platform) !== null) return context;
  }
  return {};
}

/** A tooltip with the command's shortcut, as stock's `New thread (Ctrl+N)`. */
export function withShortcut(label: string, shortcut: string | null): string {
  return shortcut === null ? label : `${label} (${shortcut})`;
}

/**
 * The project `chat.new` starts a thread in, or null to open the picker.
 * Follows the `chat.new` handler in apps/web/src/shortcuts/chatRouteCommands.ts, with
 * resolveScopedNewThreadProjectRef and shouldCreateNewThreadInCurrentProject in Sidebar.logic.ts.
 */
export function newThreadProject(
  scope: readonly string[],
  projectIds: readonly string[],
  currentProjectId: string | null,
): string | null {
  if (scope.length === 1) return scope[0]!;
  if (projectIds.length > 1) return null;
  return currentProjectId ?? projectIds[0] ?? null;
}

// Follows the thread.pin handler in apps/web/src/components/chat/useThreadLifecycle.tsx.
export function pinShortcutAction(
  thread: { pinnedAt?: string | null | undefined } | undefined,
  confirmUnpin: boolean,
): "pin" | "unpin" | "confirm-unpin" | null {
  if (thread === undefined) return null;
  if (thread.pinnedAt == null) return "pin";
  return confirmUnpin ? "confirm-unpin" : "unpin";
}

// Follows resolveAdjacentThreadId in apps/web/src/components/Sidebar.logic.ts.
export function adjacentThread(
  ordered: readonly string[],
  current: string | null,
  direction: "previous" | "next",
): string | null {
  const index = current === null ? -1 : ordered.indexOf(current);
  if (index === -1) return (direction === "previous" ? ordered.at(-1) : ordered[0]) ?? null;
  if (ordered.length === 1) return null;
  const step = direction === "previous" ? -1 : 1;
  return ordered[(index + step + ordered.length) % ordered.length] ?? null;
}

const EDITABLE_SELECTOR = [
  "input",
  "textarea",
  "select",
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
  '[role="textbox"]',
].join(",");

// Follows isEditableFocused in apps/web/src/lib/editableFocus.ts.
export function isEditable(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(EDITABLE_SELECTOR) !== null;
}
