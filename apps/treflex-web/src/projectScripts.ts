import {
  KeybindingRule,
  MAX_SCRIPT_ID_LENGTH,
  SCRIPT_RUN_COMMAND_PATTERN,
  type KeybindingCommand,
  type ProjectId,
  type ProjectScript,
  type ProjectScriptIcon,
  type ResolvedKeybindingsConfig,
  type ServerSettings,
  type T3ProjectFileScript,
} from "@t3tools/contracts";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { terminalNumber } from "@t3tools/shared/terminalLabels";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Follows apps/web/src/projectScripts.ts, lib/projectScriptKeybindings.ts and
// lib/projectScriptTerminal.ts.

/** What the script dialog edits. */
export interface IScriptInput {
  Name: string;
  Command: string;
  Icon: ProjectScriptIcon;
  RunOnWorktreeCreate: boolean;
  WaitForSetup: boolean;
  RunOnSettle: boolean;
  StopOnSettle: boolean;
  /** Null clears the shortcut; undefined leaves it as it is. */
  Keybinding?: string | null;
  PreviewUrl: string | null;
  AutoOpenPreview: boolean;
}

export const EMPTY_SCRIPT: IScriptInput = {
  Name: "",
  Command: "",
  Icon: "play",
  RunOnWorktreeCreate: false,
  WaitForSetup: false,
  RunOnSettle: false,
  StopOnSettle: false,
  Keybinding: null,
  PreviewUrl: null,
  AutoOpenPreview: false,
};

export const scriptInput = (
  script: ProjectScript,
  keybindings: ResolvedKeybindingsConfig,
): IScriptInput => ({
  Name: script.name,
  Command: script.command,
  Icon: script.icon,
  RunOnWorktreeCreate: script.runOnWorktreeCreate,
  WaitForSetup: script.runOnWorktreeCreate && script.async === false,
  RunOnSettle: script.runOnSettle ?? false,
  StopOnSettle: script.stopOnSettle ?? false,
  Keybinding: keybindingValue(keybindings, scriptCommand(script.id)),
  PreviewUrl: script.previewUrl ?? null,
  AutoOpenPreview: script.autoOpenPreview ?? false,
});

export const fileScriptInput = (script: T3ProjectFileScript): IScriptInput => ({
  Name: script.name,
  Command: script.command,
  Icon: script.icon ?? "play",
  RunOnWorktreeCreate: script.runOnWorktreeCreate ?? false,
  WaitForSetup: script.runOnWorktreeCreate === true && script.async === false,
  RunOnSettle: script.runOnSettle ?? false,
  StopOnSettle: script.stopOnSettle ?? false,
  PreviewUrl: script.previewUrl ?? null,
  AutoOpenPreview: script.previewUrl === undefined ? false : (script.autoOpenPreview ?? false),
});

/** The scripts in `t3.json` the project doesn't have yet, by command or by name. */
export const importableScripts = (
  fileScripts: readonly T3ProjectFileScript[],
  scripts: readonly ProjectScript[],
): T3ProjectFileScript[] =>
  fileScripts.filter(
    (fileScript) =>
      !scripts.some(
        (script) =>
          script.command === fileScript.command ||
          script.name.toLowerCase() === fileScript.name.toLowerCase(),
      ),
  );

export const buildScript = (id: string, input: IScriptInput): ProjectScript => ({
  id,
  name: input.Name,
  command: input.Command,
  icon: input.Icon,
  runOnWorktreeCreate: input.RunOnWorktreeCreate,
  ...(input.RunOnWorktreeCreate && input.WaitForSetup ? { async: false } : {}),
  ...(input.RunOnSettle ? { runOnSettle: true } : {}),
  ...(input.StopOnSettle ? { stopOnSettle: true } : {}),
  ...(input.PreviewUrl === null
    ? {}
    : { previewUrl: input.PreviewUrl, autoOpenPreview: input.AutoOpenPreview }),
});

/** One script at most runs on worktree creation, and one on settling: the one saved last. */
export function releaseRoles(script: ProjectScript, saved: IScriptInput): ProjectScript {
  const setup = saved.RunOnWorktreeCreate && script.runOnWorktreeCreate;
  const settle = saved.RunOnSettle && script.runOnSettle === true;
  if (!setup && !settle) return script;
  return {
    ...script,
    ...(setup ? { runOnWorktreeCreate: false } : {}),
    ...(settle ? { runOnSettle: false } : {}),
  };
}

const isScriptCommand = Schema.is(SCRIPT_RUN_COMMAND_PATTERN);

export function scriptCommand(scriptId: string): KeybindingCommand | null {
  const command = `script.${scriptId}.run`;
  return isScriptCommand(command) ? command : null;
}

export function commandScriptId(command: string): string | null {
  // Every shortcut comes through here, and the schema check is slow.
  if (!command.startsWith("script.") || !isScriptCommand(command)) return null;
  return command.slice("script.".length, -".run".length);
}

/** Shortcuts are keyed by script id across the environment, so a new id must avoid every project's. */
export const environmentScriptIds = (
  settings: ServerSettings,
  projects: readonly { id: ProjectId; scripts: readonly ProjectScript[] }[],
): string[] =>
  [
    ...settings.defaultProjectScripts,
    ...Object.values(settings.projectSettingsOverrides).flatMap(
      (entry) => entry.defaultProjectScripts ?? [],
    ),
    ...projects.flatMap((project) => resolveProjectScripts(settings, project)),
  ].map((script) => script.id);

export function nextScriptId(name: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = cleaned.slice(0, MAX_SCRIPT_ID_LENGTH).replace(/-+$/g, "") || "script";
  let id = base;
  for (let suffix = 2; taken.has(id); suffix += 1) {
    const tail = `-${suffix}`;
    id = `${base.slice(0, MAX_SCRIPT_ID_LENGTH - tail.length)}${tail}`;
  }
  return id;
}

/** The script the details row runs: the last one run, else the first that isn't automatic. */
export const primaryScript = (
  scripts: readonly ProjectScript[],
  preferredId: string | null,
): ProjectScript | null =>
  scripts.find((script) => script.id === preferredId) ??
  scripts.find((script) => !script.runOnWorktreeCreate && !script.runOnSettle) ??
  scripts.find((script) => !script.runOnSettle) ??
  null;

const decodeRule = Schema.decodeUnknownOption(KeybindingRule);

/** Null for no shortcut, undefined for one the server wouldn't take. */
export function scriptRule(
  key: string | null | undefined,
  command: KeybindingCommand | null,
): KeybindingRule | null | undefined {
  const trimmed = key?.trim() ?? "";
  if (trimmed === "") return null;
  return Option.getOrUndefined(decodeRule({ key: trimmed, command }));
}

function bindingKey({ shortcut }: ResolvedKeybindingsConfig[number]): string {
  const key = shortcut.key === " " ? "space" : shortcut.key === "escape" ? "esc" : shortcut.key;
  return [
    ...(shortcut.modKey ? ["mod"] : []),
    ...(shortcut.ctrlKey ? ["ctrl"] : []),
    ...(shortcut.metaKey ? ["meta"] : []),
    ...(shortcut.altKey ? ["alt"] : []),
    ...(shortcut.shiftKey ? ["shift"] : []),
    key,
  ].join("+");
}

/** The keys bound to a command without a `when`, in rule order: the last one wins. */
export const boundKeys = (
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand | null,
): string[] =>
  command === null
    ? []
    : keybindings
        .filter((binding) => binding.command === command && !binding.whenAst)
        .map(bindingKey);

export const keybindingValue = (
  keybindings: ResolvedKeybindingsConfig,
  command: KeybindingCommand | null,
): string | null => boundKeys(keybindings, command).at(-1) ?? null;

/** An idle shell for a script to run in, the active one first. A setup script's has no number. */
export function reusableShell(
  terminalIds: readonly string[],
  activeId: string,
  busyIds: readonly string[],
): string | null {
  const idle = terminalIds.filter(
    (id) => terminalNumber(id) !== undefined && !busyIds.includes(id),
  );
  return idle.includes(activeId) ? activeId : (idle[0] ?? null);
}
