import {
  type ClientSettings,
  type KeybindingCommand,
  type KeybindingRule,
  type KeybindingShortcut,
  type ResolvedKeybindingRule,
  type ResolvedKeybindingsConfig,
  STATIC_KEYBINDING_COMMANDS,
} from "@t3tools/contracts";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  mergeWithDefaultKeybindings,
  parseKeybindingShortcut,
  resolveShortcutForComposerModifier,
} from "@t3tools/shared/keybindings";
import { foldSearchText } from "@t3tools/shared/path";
import { groupBy } from "effect/Array";

import { conflictKey, formatShortcutKeyParts, formatShortcutLabel } from "./keybindings";
import { whenText } from "./whenExpression";

// Follows apps/web/src/components/settings/KeybindingsSettings.logic.ts.

export interface IKeybindingRow {
  Id: string;
  Command: KeybindingCommand;
  Label: string;
  Key: string;
  When: string;
  /** Null for a command with no shortcut at all. */
  Binding: ResolvedKeybindingRule | null;
  Source: "Default" | "Custom" | "Project";
  /** No shortcut, or the command's default one turned off with `when: false`. */
  Unassigned: boolean;
  DefaultKey: string | null;
  DefaultWhen: string;
  /** The shortcut where a later rule doesn't take it, in each form the send setting gives it. */
  Previews: string[];
}

export interface IKeybindingGroup {
  Id: string;
  Title: string;
  Rows: IKeybindingRow[];
}

const USAGE_LABELS: Record<string, string> = {
  "usage.cost": "Usage: Cost",
  "usage.tokens": "Usage: Tokens",
  "usage.limits": "Usage: Limits",
  "usage.period.day": "Usage: Period: Past 24h",
  "usage.period.week": "Usage: Period: 7 days",
  "usage.period.month": "Usage: Period: 30 days",
  "usage.period.quarter": "Usage: Period: 90 days",
};

const USAGE_ORDER = ["usage.open", ...Object.keys(USAGE_LABELS)];
const FIRST_USAGE_COMMAND = "usage.cost" as KeybindingCommand;

const FIXED_LABELS: Record<string, string> = {
  "workspace.focusNext": "Focus Next Workspace Area",
  "workspace.focusPrevious": "Focus Previous Workspace Area",
  "composer.sendAlternate": "Composer: Opposite Queue or Steer Action",
  "composer.sendBackground": "Composer: Start in Background",
  "composer.sendAndNewThread": "Composer: Send and Start New Thread",
  "composer.sendAndNextThread": "Composer: Send and Go to Next Thread",
  "composer.dictation": "Composer: Start or Finish Dictation",
  "thread.steerQueuedMessage": "Queue: Send First Queued Message",
  "thread.editQueuedMessage": "Queue: Edit Last Queued Message",
  "thread.copyReference": "Copy Link: Right Panel or Thread",
  "thread.recent.next": "Recent Threads: Next",
  "thread.recent.previous": "Recent Threads: Previous",
  "thread.toggleRead": "Thread: Toggle Read/Unread",
  "thread.popout": "Thread: Pop Out into Window",
  "usage.open": "Usage: Toggle",
  "view.reopenClosed": "Reopen Closed Tab",
  "preview.focusUrl": "Preview: Focus URL",
  "preview.find": "Preview: Find on Page",
  ...USAGE_LABELS,
};

const GROUPS = [
  {
    Id: "navigation",
    Title: "Navigation",
    Prefixes: [
      "navigation",
      "sidebar",
      "rightPanel",
      "commandPalette",
      "filePicker",
      "projectSearch",
      "editor",
    ],
  },
  { Id: "threads", Title: "Threads", Prefixes: ["thread", "chat", "pullRequest"] },
  { Id: "composer", Title: "Composer", Prefixes: ["composer", "modelPicker"] },
  { Id: "terminal", Title: "Terminal", Prefixes: ["terminal"] },
  { Id: "preview", Title: "Preview & diff", Prefixes: ["preview", "diff"] },
  {
    Id: "appearance",
    Title: "Appearance",
    Prefixes: ["theme", "appearance", "themeEditor"],
  },
  { Id: "scripts", Title: "Project scripts", Prefixes: ["script"] },
  { Id: "other", Title: "Other", Prefixes: [] },
];

function titleCase(segment: string): string {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[-_\s]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
}

export function commandLabel(command: string): string {
  const fixed = FIXED_LABELS[command];
  if (fixed !== undefined) return fixed;
  if (command.startsWith("script.") && command.endsWith(".run")) {
    return `Run Script: ${titleCase(command.slice("script.".length, -".run".length))}`;
  }
  return command.split(".").map(titleCase).join(": ");
}

function shortcutParts(shortcut: KeybindingShortcut): string[] {
  const parts: string[] = [];
  if (shortcut.modKey) parts.push("mod");
  if (shortcut.metaKey) parts.push("meta");
  if (shortcut.ctrlKey) parts.push("ctrl");
  if (shortcut.altKey) parts.push("alt");
  if (shortcut.shiftKey) parts.push("shift");
  parts.push(shortcut.key === " " ? "space" : shortcut.key === "escape" ? "esc" : shortcut.key);
  return parts;
}

export const shortcutText = (shortcut: KeybindingShortcut): string =>
  shortcutParts(shortcut).join("+");

interface IHeldRule {
  Rule: ResolvedKeybindingRule;
  Key: string;
  When: string;
}

const held = (rule: ResolvedKeybindingRule): IHeldRule => ({
  Rule: rule,
  Key: shortcutText(rule.shortcut),
  When: whenText(rule.whenAst),
});

const DEFAULTS = groupBy(DEFAULT_RESOLVED_KEYBINDINGS.map(held), (entry) => entry.Rule.command);

/** The default a rule stands in for, which an edited rule doesn't record. */
function defaultOf(rule: IHeldRule, own: readonly IHeldRule[]): IHeldRule | undefined {
  const defaults = DEFAULTS[rule.Rule.command] ?? [];
  // A default the command still has, or that is unassigned, can't be the one replaced.
  const isBound = (entry: IHeldRule) =>
    own.some(
      (other) => other.Key === entry.Key && (other.When === entry.When || other.When === "false"),
    );
  const pick = (matches: (entry: IHeldRule) => boolean) =>
    defaults.find((entry) => matches(entry) && !isBound(entry)) ?? defaults.find(matches);
  return (
    defaults.find((entry) => entry.Key === rule.Key && entry.When === rule.When) ??
    (rule.When === "false" ? defaults.find((entry) => entry.Key === rule.Key) : undefined) ??
    pick((entry) => entry.When === rule.When) ??
    pick(() => true)
  );
}

function compareCommands(
  left: KeybindingCommand,
  right: KeybindingCommand,
  key: (command: KeybindingCommand) => string = (command) => command,
): number {
  const leftRank = USAGE_ORDER.indexOf(left);
  const rightRank = USAGE_ORDER.indexOf(right);
  if (leftRank !== -1 && rightRank !== -1) return leftRank - rightRank;
  return key(leftRank === -1 ? left : FIRST_USAGE_COMMAND).localeCompare(
    key(rightRank === -1 ? right : FIRST_USAGE_COMMAND),
  );
}

function previewsOf(
  rules: readonly IHeldRule[],
  platform: string,
  sendShortcut: ClientSettings["sendShortcut"],
): string[][] {
  const previews = rules.map(() => new Set<string>());
  const modes =
    sendShortcut === "mod-enter-multiline" ? [false, true] : [sendShortcut === "mod-enter"];
  for (const requiresModifier of modes) {
    const later = new Set<string>();
    for (const [index, { Rule, When }] of [...rules.entries()].toReversed()) {
      if (When === "false") continue;
      const shortcut = resolveShortcutForComposerModifier(Rule, requiresModifier);
      const key = conflictKey(shortcut, platform);
      const conditional = `${key}:${When === "true" ? "" : When}`;
      if (!later.has(`${key}:`) && !later.has(conditional))
        previews[index]!.add(formatShortcutLabel(shortcut, platform));
      later.add(conditional);
    }
  }
  return previews.map((labels) => [...labels]);
}

/** Every command's shortcuts, with a row for each command that has none. */
export function keybindingRows(
  keybindings: ResolvedKeybindingsConfig,
  platform: string,
  sendShortcut: ClientSettings["sendShortcut"] = "enter",
): IKeybindingRow[] {
  const rules = mergeWithDefaultKeybindings(keybindings).map(held);
  const byCommand = groupBy(rules, (entry) => entry.Rule.command);
  const previews = previewsOf(rules, platform, sendShortcut);
  const rows = new Map<string, IKeybindingRow>();
  for (const [index, rule] of rules.entries()) {
    const { Rule, Key, When } = rule;
    const original = defaultOf(rule, byCommand[Rule.command] ?? []);
    const Id = `${Rule.command}\0${Key}\0${When}`;
    rows.set(Id, {
      Id,
      Command: Rule.command,
      Label: commandLabel(Rule.command),
      Key,
      When,
      Binding: Rule,
      Source: Rule.command.startsWith("script.")
        ? "Project"
        : original?.Key === Key && original.When === When
          ? "Default"
          : "Custom",
      Unassigned: When === "false" && original?.Key === Key,
      DefaultKey: original?.Key ?? null,
      DefaultWhen: original?.When ?? "",
      Previews: previews[index]!,
    });
  }
  for (const command of STATIC_KEYBINDING_COMMANDS) {
    if (command in byCommand) continue;
    const Id = `${command}\0\0`;
    rows.set(Id, {
      Id,
      Command: command,
      Label: commandLabel(command),
      Key: "",
      When: "",
      Binding: null,
      Source: "Default",
      Unassigned: true,
      DefaultKey: null,
      DefaultWhen: "",
      Previews: [],
    });
  }
  return [...rows.values()].sort(
    (left, right) =>
      compareCommands(left.Command, right.Command) || left.Key.localeCompare(right.Key),
  );
}

export function groupKeybindingRows(rows: readonly IKeybindingRow[]): IKeybindingGroup[] {
  const byGroup = groupBy(rows, (row) => {
    const prefix = row.Command.split(".")[0] ?? "";
    return GROUPS.find((group) => group.Prefixes.includes(prefix))?.Id ?? "other";
  });
  return GROUPS.flatMap(({ Id, Title }) => {
    const own = byGroup[Id];
    return own === undefined ? [] : [{ Id, Title, Rows: own }];
  });
}

/** Every command a shortcut can be added to, by label. */
export function commandChoices(
  rows: readonly IKeybindingRow[],
): { Command: KeybindingCommand; Label: string }[] {
  const labels = new Map(rows.map((row) => [row.Command, row.Label]));
  return [...labels]
    .map(([Command, Label]) => ({ Command, Label }))
    .sort((left, right) => compareCommands(left.Command, right.Command, commandLabel));
}

export const commandMatches = (choice: { Command: string; Label: string }, query: string) =>
  foldSearchText(`${choice.Command} ${choice.Label}`).includes(foldSearchText(query.trim()));

const always = (when: string) => when === "" || when === "true";
const conflicting = (left: string, right: string) =>
  left !== "false" && right !== "false" && (always(left) || always(right) || left === right);

/** The labels of the other commands a shortcut would also reach. */
export function conflictLabels(
  rows: readonly IKeybindingRow[],
  draft: { RowId: string | null; Key: string; When: string },
  platform: string,
): string[] {
  const shortcut = draft.Key.trim() === "" ? null : parseKeybindingShortcut(draft.Key);
  if (!shortcut) return [];
  const key = conflictKey(shortcut, platform);
  const labels = rows
    .filter(
      (row) =>
        row.Id !== draft.RowId &&
        row.Binding !== null &&
        conflictKey(row.Binding.shortcut, platform) === key &&
        conflicting(row.When, draft.When),
    )
    .map((row) => row.Label);
  return [...new Set(labels)].toSorted();
}

const KEY_ALIASES = new Map([
  ["cmd", "meta"],
  ["command", "meta"],
  ["⌘", "meta"],
  ["control", "ctrl"],
  ["⌃", "ctrl"],
  ["option", "alt"],
  ["⌥", "alt"],
  ["⇧", "shift"],
  ["escape", "esc"],
]);

function keyToken(part: string): string {
  const token = foldSearchText(part);
  return KEY_ALIASES.get(token) ?? token;
}

/** Rows matching a name, a condition, a source, or keys in any order and spelling. */
export function matchingKeybindingRows(
  rows: readonly IKeybindingRow[],
  query: string,
  platform: string,
): readonly IKeybindingRow[] {
  const text = foldSearchText(query.trim());
  if (text === "") return rows;
  if (text === "+") return rows.filter((row) => row.Binding?.shortcut.key === "+");
  const matches = (field: string) => foldSearchText(field).includes(text);
  const tokens = text
    .replace(/[⌘⌃⌥⇧]/g, " $& ")
    .split(/[+\s]+/)
    .filter(Boolean)
    .map(keyToken);
  // A leading +, a doubled separator (cmd++) or a trailing + in ⌘+ is the key itself.
  if (/^\+|\+\s*\+|[⌘⌃⌥⇧]\s*\+$/.test(text)) tokens.push("+");
  const matchesKeys = (shortcut: KeybindingShortcut) => {
    const parts = [...shortcutParts(shortcut), ...formatShortcutKeyParts(shortcut, platform)].map(
      keyToken,
    );
    return tokens.length > 0 && tokens.every((token) => parts.includes(token));
  };
  return rows.filter(
    (row) =>
      [row.Command, row.Label, row.Key, row.When, row.Source].some(matches) ||
      (row.Unassigned && matches("Unassigned")) ||
      (!row.Unassigned && row.When === "" && matches("Always")) ||
      (row.Binding !== null &&
        (matches(formatShortcutLabel(row.Binding.shortcut, platform)) ||
          matchesKeys(row.Binding.shortcut))),
  );
}

/** A row's rule as the keybindings file writes it, for the server to find and replace. */
export const rowRule = (row: Pick<IKeybindingRow, "Command" | "Key" | "When">): KeybindingRule => ({
  command: row.Command,
  key: row.Key,
  ...(row.When.trim() === "" ? {} : { when: row.When }),
});
