import type { JSX } from "@solidjs/web";
import type { ProjectScript, ServerSettings, T3ProjectFileScript } from "@t3tools/contracts";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { createSignal, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment, { keybindings } from "./Environment";
import { ChevronDown, Plus, Settings } from "./icons";
import type { IWireProject } from "./Infrastructure/wire";
import { useNavigation } from "./navigation";
import ProjectFile, { emptyProjectFile, readProjectFile } from "./projectFile";
import { type IScriptRequest, ProjectScriptDialog, ScriptIcon } from "./ProjectScriptDialog";
import {
  EMPTY_SCRIPT,
  fileScriptInput,
  importableScripts,
  type IScriptInput,
  scriptCommand,
  scriptInput,
} from "./projectScripts";
import { projectOverridePatch, projectOverrides } from "./projectSettings";
import { defaultScripts, deleteScript, type IScriptResult, saveScript } from "./ScriptEdits";
import { saveServerSettings } from "./Settings";
import { DEFAULT_ACTIONS_ID } from "./settingsPages";
import { ResetButton, SettingsRowFrame, SettingsSection } from "./SettingsView";
import { Button } from "./ui/Button";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";

const TAG =
  "shrink-0 rounded-sm border border-border/60 px-1.5 py-px text-2xs font-normal text-muted-foreground";

type ISaveScript = (
  scriptId: string | null,
  input: IScriptInput,
  created: boolean,
) => Promise<IScriptResult | undefined>;

/** The scripts every project inherits unless it has its own. */
export function DefaultActions() {
  const scripts = useSelect(defaultScripts, useProvider(Environment));
  return <ActionsSection projectId={null} scripts={scripts()} />;
}

/** A project's own scripts, or the ones it inherits, with those its `t3.json` declares to import. */
export function ProjectActions(props: { project: IWireProject }) {
  const project = untrack(() => props.project);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const file = useProvider(ProjectFile, emptyProjectFile);
  const fileState = useEntity(file);
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  onSettled(
    () =>
      void dispatch(readProjectFile, file, environmentState().EnvironmentId, project.workspaceRoot),
  );
  const config = () => environmentState().Replica.Config ?? null;
  const scripts = (): readonly ProjectScript[] => {
    const held = config();
    return held === null
      ? []
      : resolveProjectScripts(
          held.settings as unknown as ServerSettings,
          project as unknown as Parameters<typeof resolveProjectScripts>[1],
        );
  };
  const importable = () => importableScripts(fileState().Scripts, scripts());
  const owned = () => {
    const held = config();
    return held !== null && projectOverrides(held, project).defaultProjectScripts !== undefined;
  };
  const importScript = async (
    script: T3ProjectFileScript,
    save: ISaveScript,
    ask: (request: IScriptRequest) => void,
  ) => {
    const input = { ...fileScriptInput(script), Keybinding: null };
    const saved = await save(null, input, false);
    if (saved != null && saved.Error !== null)
      ask({ ScriptId: null, Initial: input, Error: saved.Error });
  };
  return (
    <ActionsSection
      projectId={project.id}
      scripts={scripts()}
      reset={
        <Show when={owned() && config()}>
          {(held) => (
            <ResetButton
              label="project actions"
              onClick={() =>
                void dispatch(
                  saveServerSettings,
                  environment,
                  projectOverridePatch(held(), project.id, "defaultProjectScripts", undefined),
                )
              }
            />
          )}
        </Show>
      }
      action={(save, ask) => (
        <Show when={importable().length > 0}>
          <Button
            size="xs"
            variant="ghost"
            class="ms-auto"
            aria-haspopup="menu"
            aria-expanded={menu() === null ? "false" : "true"}
            disabled={!environmentState().Local.ScriptEdits.MayBind}
            onClick={(event) => {
              const trigger = event.currentTarget;
              setMenu((held) => (held === null ? trigger : null));
            }}
            onKeyDown={(event) => {
              const trigger = event.currentTarget;
              openMenuFromKeys(event, () => setMenu(trigger));
            }}
          >
            Import scripts
            <ChevronDown class="size-3.5" />
          </Button>
          <Presence when={menu()} keyed>
            {(anchor) => (
              <MenuPopup anchor={anchor()} align="end" onClose={() => setMenu(null)}>
                <MenuGroup>
                  <MenuGroupLabel>Import from t3.json</MenuGroupLabel>
                  <p class="m-0 max-w-80 px-2 pb-2 text-pretty text-sm text-muted-foreground">
                    Add actions declared by this checkout without editing them first.
                  </p>
                </MenuGroup>
                <MenuSeparator />
                <For each={importable()}>
                  {(script) => (
                    <MenuItem onClick={() => void importScript(script, save, ask)}>
                      <ScriptIcon icon={script.icon ?? "play"} class="size-4 shrink-0" />
                      <div class="min-w-0 flex-1">
                        <div dir="auto" class="w-fit max-w-full truncate font-medium">
                          {script.name}
                        </div>
                        <div class="truncate font-mono text-muted-foreground">{script.command}</div>
                      </div>
                    </MenuItem>
                  )}
                </For>
              </MenuPopup>
            )}
          </Presence>
        </Show>
      )}
    >
      <Show when={fileState().Invalid}>
        <SettingsRowFrame
          title={<span class="text-warning">t3.json is invalid</span>}
          description="A t3.json exists in this checkout but fails to parse, so every action and icon it declares is ignored. Check the JSON syntax and icon values."
        />
      </Show>
    </ActionsSection>
  );
}

// Follows ProjectActionsSettings.tsx and ProjectActionsList.tsx in
// apps/web/src/components/settings.
function ActionsSection(props: {
  /** Null for the environment's default scripts. */
  projectId: string | null;
  scripts: readonly ProjectScript[];
  action?: (save: ISaveScript, ask: (request: IScriptRequest) => void) => JSX.Element;
  reset?: JSX.Element;
  children?: JSX.Element;
}) {
  const projectId = untrack(() => props.projectId);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const scripts = () => props.scripts;
  const bindings = useSelect(keybindings, environment);
  const navigation = useNavigation();
  const dispatch = useDispatch();
  const [request, setRequest] = createSignal<IScriptRequest | null>(null);
  const edits = () => environmentState().Local.ScriptEdits;

  const ActionRow = (props: { script: ProjectScript }) => {
    const shortcut = () => {
      const command = scriptCommand(props.script.id);
      return command === null ? null : navigation.shortcut(command);
    };
    return (
      <div class="group">
        <SettingsRowFrame
          title={
            <span class="flex min-w-0 items-center gap-2">
              <ScriptIcon icon={props.script.icon} class="size-4 shrink-0 text-muted-foreground" />
              <span dir="auto" class="min-w-0 truncate">
                {props.script.name}
              </span>
              <Show when={props.script.runOnWorktreeCreate}>
                <span class={TAG}>setup</span>
              </Show>
              <Show when={props.script.runOnSettle}>
                <span class={TAG}>on settle</span>
              </Show>
              <Show when={props.script.previewUrl}>
                <span class={`${TAG} max-sm:hidden`}>preview · desktop only</span>
              </Show>
            </span>
          }
          description={
            <code class="block max-w-full truncate font-mono">{props.script.command}</code>
          }
          control={
            <>
              <Show when={shortcut()}>
                {(keys) => <span class="text-xs text-muted-foreground">{keys()}</span>}
              </Show>
              <span class="flex shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`Edit ${props.script.name}`}
                  disabled={!edits().MayBind}
                  onClick={() =>
                    setRequest({
                      ScriptId: props.script.id,
                      Initial: scriptInput(props.script, bindings()),
                    })
                  }
                >
                  <Settings class="size-3.5" />
                </Button>
              </span>
            </>
          }
        />
      </div>
    );
  };

  const save = (scriptId: string | null, input: IScriptInput, created: boolean) =>
    dispatch(saveScript, edits().$Id, projectId, scriptId, input, created);

  return (
    <>
      <SettingsSection
        title={projectId === null ? "Default actions" : "Actions"}
        {...(projectId === null
          ? { description: "Inherited by every project on this environment unless overridden." }
          : {})}
        action={props.action?.(save, setRequest)}
      >
        <Show
          when={scripts().length > 0}
          fallback={
            <p class="m-0 px-4 py-2 text-sm text-muted-foreground">No actions configured.</p>
          }
        >
          <For each={scripts()}>{(script) => <ActionRow script={script} />}</For>
        </Show>
        <SettingsRowFrame
          {...(projectId === null ? { settingId: DEFAULT_ACTIONS_ID } : {})}
          title={
            <>
              <span class="inline-flex items-center gap-2">
                <Plus class="size-3.5 text-muted-foreground" />
                Add action
              </span>
              {props.reset}
            </>
          }
          description={
            projectId === null
              ? "Runs in each project's checkout or worktree, with an optional shortcut."
              : "Runs in this checkout or its worktree, with an optional shortcut."
          }
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={!edits().MayBind}
              onClick={() => setRequest({ ScriptId: null, Initial: EMPTY_SCRIPT })}
            >
              <Plus class="size-3.5" />
              Add
            </Button>
          }
        />
        {props.children}
      </SettingsSection>
      <Presence when={request()} keyed>
        {(held) => (
          <ProjectScriptDialog
            request={held()}
            scripts={scripts()}
            canEdit={edits().MayBind}
            canBind={edits().MayBind}
            onSave={save}
            onDelete={(scriptId) => void dispatch(deleteScript, edits().$Id, projectId, scriptId)}
            onClose={() => setRequest(null)}
          />
        )}
      </Presence>
    </>
  );
}
