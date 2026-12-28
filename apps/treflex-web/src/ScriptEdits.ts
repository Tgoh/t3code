import type {
  KeybindingRule,
  ProjectId,
  ProjectScript,
  ResolvedKeybindingsConfig,
  ServerSettings,
} from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  getData,
  select,
  type SelectorGenerator,
} from "treflex";

import { checkout, type IThreadPart } from "./checkout";
import { ServerError } from "./Infrastructure/serverError";
import {
  changeKeybindingEffect,
  type IKeybindingChange,
  type IWireSettingsPatch,
  updateServerSettingsEffect,
} from "./Infrastructure/settings";
import { toast, toastFailure } from "./Infrastructure/toasts";
import {
  boundKeys,
  buildScript,
  environmentScriptIds,
  type IScriptInput,
  keybindingValue,
  nextScriptId,
  releaseRoles,
  scriptCommand,
  scriptRule,
} from "./projectScripts";

/** Script saves, one at a time, so that each starts from the list the last one left. */
export interface IScriptEdits extends Entity<IScriptEdits> {
  EnvironmentId: string;
  /** Whether this client's session may change keyboard shortcuts. */
  MayBind: boolean;
  /** The last save's reply, until the config stream moves on from `Streamed`. */
  Saved: { ProjectId: string | null; Streamed: string; Settings: ServerSettings } | null;
}

export const getDefaultScriptEdits = (
  environmentId: string,
  mayBind: boolean,
): Omit<IScriptEdits, "$Id"> => ({ EnvironmentId: environmentId, MayBind: mayBind, Saved: null });

export interface IScriptResult {
  /** Set once the script is on the server, even if its shortcut then failed. */
  ScriptId: string | null;
  Error: string | null;
}

interface IScriptProject {
  id: ProjectId;
  scripts: readonly ProjectScript[];
}

function* streamedSettings(draft: Entity<any>): SelectorGenerator<ServerSettings | null> {
  const settings = (yield* getData(draft, "Replica"))?.Config?.settings;
  return (settings as unknown as ServerSettings | undefined) ?? null;
}

function* projectOf(
  draft: Entity<any>,
  projectId: string,
): SelectorGenerator<IScriptProject | null> {
  const project = (yield* getData(draft, "Replica"))?.Shell.Projects[projectId];
  return (project as unknown as IScriptProject | undefined) ?? null;
}

/** The scripts of a thread's project, its settings' own or the environment's. */
export function* threadScripts(draft: IThreadPart): SelectorGenerator<readonly ProjectScript[]> {
  const place = yield* checkout(draft);
  const project = place === null ? null : yield* projectOf(draft, place.ProjectId);
  if (project === null) return [];
  const settings = yield* streamedSettings(draft);
  return settings === null ? project.scripts : resolveProjectScripts(settings, project);
}

const NO_SCRIPTS: readonly ProjectScript[] = [];

/** The scripts every project without its own runs. */
export function* defaultScripts(draft: Entity<any>): SelectorGenerator<readonly ProjectScript[]> {
  return (yield* streamedSettings(draft))?.defaultProjectScripts ?? NO_SCRIPTS;
}

interface IScriptChange {
  Settings: ServerSettings;
  /** Null for the environment's default scripts. */
  Project: IScriptProject | null;
  Scripts: readonly ProjectScript[];
}

const scriptsIn = (settings: ServerSettings, project: IScriptProject | null) =>
  project === null ? settings.defaultProjectScripts : resolveProjectScripts(settings, project);

const listOf = (settings: ServerSettings, project: IScriptProject | null) =>
  JSON.stringify(scriptsIn(settings, project));

/** The scripts as the server last had them, or null before its settings arrive. */
function* current(
  draft: IScriptEdits,
  projectId: string | null,
): SelectorGenerator<IScriptChange | null> {
  const streamed = yield* streamedSettings(draft);
  const project = projectId === null ? null : yield* projectOf(draft, projectId);
  if (streamed === null || (projectId !== null && project === null)) return null;
  const saved = draft.Saved;
  const settings =
    saved !== null && saved.ProjectId === projectId && saved.Streamed === listOf(streamed, project)
      ? saved.Settings
      : streamed;
  return {
    Settings: settings,
    Project: project,
    Scripts: scriptsIn(settings, project),
  };
}

const NOT_LOADED = "The action settings aren't loaded yet.";

function scriptsPatch(
  { Settings: settings, Project: project }: IScriptChange,
  next: readonly ProjectScript[],
  overrides: boolean,
) {
  if (project === null) return { defaultProjectScripts: next };
  if (!overrides) return { projectScriptOverrides: { [project.id]: next } };
  return {
    projectSettingsOverrides: {
      [project.id]: {
        ...settings.projectSettingsOverrides[project.id],
        defaultProjectScripts: next,
      },
    },
  };
}

function* writeScripts(
  draft: IScriptEdits,
  held: IScriptChange,
  next: readonly ProjectScript[],
): ActionGenerator<string | null> {
  const { Project: project } = held;
  const overrides =
    (yield* getData(draft, "Replica"))?.Config?.environment?.capabilities
      .projectSettingsOverrides === true;
  const [failure, reply] = yield* attempt(
    updateServerSettingsEffect({
      EnvironmentId: draft.EnvironmentId,
      Patch: scriptsPatch(held, next, overrides) as unknown as IWireSettingsPatch,
      InstanceMutation: null,
    }),
    ServerError,
  );
  if (failure) return failure.message;
  const saved = reply as unknown as ServerSettings;
  const streamed = yield* select(streamedSettings, draft);
  const list = streamed === null ? "" : listOf(streamed, project);
  draft.Saved =
    list === listOf(saved, project)
      ? null
      : { ProjectId: project?.id ?? null, Streamed: list, Settings: saved };
  return null;
}

/** Whether another list still has the script once this one is left with `next`. */
function* keptElsewhere(
  draft: IScriptEdits,
  { Settings: settings, Project: project }: IScriptChange,
  next: readonly ProjectScript[],
  scriptId: string,
): SelectorGenerator<boolean> {
  const projects = Object.values((yield* getData(draft, "Replica"))?.Shell.Projects ?? {});
  if (project === null)
    return environmentScriptIds(
      { ...settings, defaultProjectScripts: next },
      projects as unknown as IScriptProject[],
    ).includes(scriptId);
  const { [project.id]: _own, ...otherOverrides } = settings.projectSettingsOverrides;
  return environmentScriptIds(
    { ...settings, projectSettingsOverrides: otherOverrides },
    projects.filter((other) => other.id !== project.id) as unknown as IScriptProject[],
  ).includes(scriptId);
}

/** Makes `rule` the script's one shortcut, or with null clears it. */
function* bind(
  draft: IScriptEdits,
  scriptId: string,
  rule: KeybindingRule | null,
): ActionGenerator<string | null> {
  const command = scriptCommand(scriptId);
  const held = (yield* getData(draft, "Replica"))?.Config?.keybindings as unknown as
    | ResolvedKeybindingsConfig
    | undefined;
  const bound = boundKeys(held ?? [], command).flatMap((key) => scriptRule(key, command) ?? []);
  const last = rule === null ? undefined : bound.pop();
  const changes = bound.map((old): IKeybindingChange => ({ Kind: "remove", Rule: old }));
  if (rule !== null)
    changes.push({
      Kind: "upsert",
      Rule: rule,
      Replace: last === undefined || last.key === rule.key ? null : last,
    });
  for (const change of changes) {
    const [failure] = yield* attempt(
      changeKeybindingEffect({ EnvironmentId: draft.EnvironmentId, Change: change }),
      ServerError,
    );
    if (failure) return failure.message;
  }
  return null;
}

/**
 * Adds a script, or with a `scriptId` changes that one. `created` says an earlier try added it and
 * only its shortcut failed, so it is saved even if the config stream hasn't shown it yet. A null
 * `projectId` is the environment's default scripts.
 */
export const saveScript = action(function* saveScript(
  draft: IScriptEdits,
  projectId: string | null,
  scriptId: string | null,
  input: IScriptInput,
  created = false,
): ActionGenerator<IScriptResult> {
  const held = yield* select((edits: IScriptEdits) => current(edits, projectId), draft);
  if (held === null) return { ScriptId: scriptId, Error: NOT_LOADED };
  const { Settings: settings, Scripts: scripts } = held;
  const exists = scripts.some((script) => script.id === scriptId);
  if (scriptId !== null && !exists && !created)
    return { ScriptId: null, Error: "Script not found." };
  const projects = (yield* getData(draft, "Replica"))?.Shell.Projects ?? {};
  const id =
    scriptId ??
    nextScriptId(input.Name, [
      ...scripts.map((script) => script.id),
      ...environmentScriptIds(settings, Object.values(projects) as unknown as IScriptProject[]),
    ]);
  const command = scriptCommand(id);
  const keybindings = ((yield* getData(draft, "Replica"))?.Config?.keybindings ??
    DEFAULT_RESOLVED_KEYBINDINGS) as unknown as ResolvedKeybindingsConfig;
  const changesKeys =
    input.Keybinding !== undefined &&
    (input.Keybinding?.trim() || null) !== keybindingValue(keybindings, command);
  if (changesKeys && !draft.MayBind)
    return { ScriptId: scriptId, Error: "This connection cannot change keyboard shortcuts." };
  const rule = changesKeys ? scriptRule(input.Keybinding, command) : null;
  if (rule === undefined) return { ScriptId: scriptId, Error: "Invalid keybinding." };
  const script = buildScript(id, input);
  const next = [
    ...scripts.map((other) => (other.id === id ? script : releaseRoles(other, input))),
    ...(exists ? [] : [script]),
  ];
  const refused = yield* writeScripts(draft, held, next);
  if (refused !== null) return { ScriptId: scriptId, Error: refused };
  return { ScriptId: id, Error: changesKeys ? yield* bind(draft, id, rule) : null };
});

/** Deletes a script, and its shortcut unless a script elsewhere shares it. */
export const deleteScript = action(function* deleteScript(
  draft: IScriptEdits,
  projectId: string | null,
  scriptId: string,
): ActionGenerator {
  const held = yield* select((edits: IScriptEdits) => current(edits, projectId), draft);
  const script = held?.Scripts.find((other) => other.id === scriptId);
  if (held === null || script === undefined) return;
  const next = held.Scripts.filter((other) => other !== script);
  let refused = yield* writeScripts(draft, held, next);
  const kept = yield* select(
    (edits: IScriptEdits) => keptElsewhere(edits, held, next, scriptId),
    draft,
  );
  if (refused === null && draft.MayBind && !kept) refused = yield* bind(draft, scriptId, null);
  if (refused !== null)
    yield* toastFailure(
      projectId === null ? "Failed to save project actions" : "Could not delete action",
      { message: refused } as ServerError,
    );
  else if (projectId !== null)
    yield* toast({ Kind: "success", Title: `Deleted action "${script.name}"` });
});
