// Follows ProjectSettingsPanel.tsx, ProjectsSettings.tsx and the project rows of
// ProjectDefaultsSettings.tsx in apps/web/src/components/settings.
import type { SpeechCustomWords } from "@t3tools/contracts";
import { createMemo, For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { ProjectBadge } from "./brand";
import { ProjectActions } from "./DefaultActions";
import { DictionaryEditor } from "./DictionaryEditor";
import Environment from "./Environment";
import { ChevronRight, FolderOpen, FolderPlus } from "./icons";
import type { IWireServerConfig } from "./Infrastructure/settings";
import type { IWireProject } from "./Infrastructure/wire";
import { useNavigation } from "./navigation";
import ProjectFile, { emptyProjectFile, type IProjectFile, readProjectFile } from "./projectFile";
import {
  GROUPING_LABELS,
  groupingKey,
  type IGroupingMode,
  type IProjectOverrides,
  projectModelChoice,
  projectOverridePatch,
  projectOverrides,
  projectWorkspace,
  sharedWords,
  withGroupingOverride,
} from "./projectSettings";
import { saveServerSettings, writeSetting } from "./Settings";
import { ResetButton, SettingsRowFrame, SettingsSection } from "./SettingsView";
import { TaskModelPicker } from "./TaskModelPicker";
import { Button } from "./ui/Button";
import { EmptyMedia } from "./ui/Empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";

const WORKSPACE_LABELS = { local: "Current checkout", worktree: "New worktree" } as const;
const SELECT = "w-full md:w-auto md:min-w-44";

/** How the project's new threads start and its actions, which its `t3.json` can also give. */
export function ProjectDefaults(props: { project: IWireProject }) {
  const root = untrack(() => props.project.workspaceRoot);
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const file = useProvider(ProjectFile, emptyProjectFile);
  const fileState = useEntity(file);
  onSettled(() => void dispatch(readProjectFile, file, environmentState().EnvironmentId, root));
  return (
    <>
      <Show when={environmentState().Replica.Config}>
        {(config) => (
          <NewThreadRows project={props.project} config={config()} fileMode={fileState().EnvMode} />
        )}
      </Show>
      <ProjectActions project={props.project} file={fileState()} />
      <Show when={environmentState().Replica.Config}>
        {(config) => <ProjectDictionary project={props.project} config={config()} />}
      </Show>
    </>
  );
}

function NewThreadRows(props: {
  project: IWireProject;
  config: IWireServerConfig;
  fileMode: IProjectFile["EnvMode"];
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const workspace = () => projectWorkspace(props.config, props.project, props.fileMode);
  const choice = createMemo(() => projectModelChoice(props.config, props.project));
  const own = createMemo(() => projectOverrides(props.config, props.project));
  const save = <K extends keyof IProjectOverrides>(
    key: K,
    value: IProjectOverrides[K] | undefined,
  ) =>
    void dispatch(
      saveServerSettings,
      environment,
      projectOverridePatch(props.config, props.project.id, key, value),
    );
  return (
    <SettingsSection title="New threads">
      <SettingsRowFrame
        title={
          <>
            Model
            <Show when={own().defaultModelSelection !== undefined}>
              <ResetButton
                label="project model"
                onClick={() => save("defaultModelSelection", undefined)}
              />
            </Show>
          </>
        }
        description={
          <>
            Model for new threads in this project.
            <Show when={choice().Note}>{(note) => <span class="block pt-1">{note()}</span>}</Show>
          </>
        }
        control={
          <Show
            when={choice().Selection}
            fallback={<span class="text-sm text-muted-foreground">No providers available</span>}
          >
            {(selection) => (
              <TaskModelPicker
                name="Model"
                providers={choice().Providers}
                unusable={choice().Unusable}
                selection={selection()}
                disabled={false}
                offersOptions={choice().Note === null}
                picksCurrent={own().defaultModelSelection === undefined}
                onChange={(next) => save("defaultModelSelection", next)}
              />
            )}
          </Show>
        }
      />
      <SettingsRowFrame
        title={
          <>
            Workspace
            <Show when={own().defaultThreadEnvMode !== undefined}>
              <ResetButton
                label="project workspace"
                onClick={() => save("defaultThreadEnvMode", undefined)}
              />
            </Show>
          </>
        }
        description="Where new threads in this project start."
        control={
          <Select
            value={workspace()}
            onValueChange={(mode) => {
              if (mode === "local" || mode === "worktree") save("defaultThreadEnvMode", mode);
            }}
          >
            <SelectTrigger size="sm" class={SELECT} aria-label="Workspace">
              <SelectValue>{WORKSPACE_LABELS[workspace()]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="local">{WORKSPACE_LABELS.local}</SelectItem>
              <SelectItem value="worktree">{WORKSPACE_LABELS.worktree}</SelectItem>
            </SelectPopup>
          </Select>
        }
      />
    </SettingsSection>
  );
}

// Follows ProjectDictionaryRow in apps/web/src/components/settings/VoiceSettingsPanel.tsx.
function ProjectDictionary(props: { project: IWireProject; config: IWireServerConfig }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const own = createMemo(() => projectOverrides(props.config, props.project));
  const save = (words: SpeechCustomWords | undefined) =>
    void dispatch(
      saveServerSettings,
      environment,
      projectOverridePatch(props.config, props.project.id, "speechProjectCustomWords", words),
    );
  return (
    <SettingsSection title="Dictation">
      <SettingsRowFrame
        title={
          <>
            Project dictionary
            <Show when={own().speechProjectCustomWords !== undefined}>
              <ResetButton label="project dictionary" onClick={() => save(undefined)} />
            </Show>
          </>
        }
        description={`Used by everyone who dictates in ${props.project.title}.`}
      >
        <DictionaryEditor
          label="project dictionary"
          words={sharedWords(props.config, props.project)}
          onChange={save}
        />
      </SettingsRowFrame>
    </SettingsSection>
  );
}

const GROUPING_MODES = Object.keys(GROUPING_LABELS) as IGroupingMode[];

/** How the project's folder joins others in the sidebar. */
export function ProjectCheckouts(props: { project: IWireProject }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const key = () => groupingKey(environmentState().EnvironmentId, props.project);
  const client = () => environmentState().Local.ClientSettings;
  const chosen = () => client()?.sidebarProjectGroupingOverrides?.[key()] ?? "inherit";
  const label = () => {
    const mode = chosen();
    if (mode !== "inherit") return GROUPING_LABELS[mode];
    return `Default (${GROUPING_LABELS[client()?.sidebarProjectGroupingMode ?? "repository"]})`;
  };
  return (
    <SettingsSection title="Checkouts">
      <p class="m-0 px-4 py-2.5 text-xs text-muted-foreground">
        Grouping rule decides how each checkout joins project groups in the sidebar. Changing it can
        move a checkout to a different project.
      </p>
      <SettingsRowFrame
        title={environmentState().Label}
        description={<span dir="ltr">{props.project.workspaceRoot}</span>}
        control={
          <Select
            value={chosen()}
            onValueChange={(mode) =>
              void dispatch(writeSetting, environment, {
                Store: "client",
                Patch: {
                  sidebarProjectGroupingOverrides: withGroupingOverride(
                    client()?.sidebarProjectGroupingOverrides,
                    key(),
                    mode as IGroupingMode | "inherit",
                  ),
                },
              })
            }
          >
            <SelectTrigger
              size="sm"
              class={SELECT}
              aria-label={`Grouping rule for ${props.project.workspaceRoot}`}
            >
              <SelectValue>{label()}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value="inherit">Use global default</SelectItem>
              <For each={GROUPING_MODES}>
                {(mode) => <SelectItem value={mode}>{GROUPING_LABELS[mode]}</SelectItem>}
              </For>
            </SelectPopup>
          </Select>
        }
      />
    </SettingsSection>
  );
}

/** The Projects page before a project is picked. */
export function ChooseProject(props: {
  projects: IWireProject[];
  onChoose: (projectId: string) => void;
}) {
  const navigation = useNavigation();
  return (
    <>
      <div class="mx-auto flex w-full max-w-150 flex-col items-center gap-7 text-center [&_[data-slot=empty-media]]:mb-0">
        <EmptyMedia variant="icon">
          <FolderOpen />
        </EmptyMedia>
        <div class="flex max-w-120 flex-col gap-1.5">
          <h2 class="m-0 text-sm font-semibold text-foreground">Choose a project</h2>
          <p class="m-0 text-balance text-sm text-muted-foreground">
            Choose a project to manage its name, icon, checkouts and actions.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => navigation.setPalette("add-project")}>
          <FolderPlus />
          Add project
        </Button>
      </div>
      <Show when={props.projects.length > 0}>
        <SettingsSection title="Your projects">
          <For each={props.projects}>
            {(project) => {
              const id = untrack(() => project.id);
              return (
                <button
                  type="button"
                  class="flex w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-3 text-left outline-none [contain-intrinsic-block-size:auto_44px] [content-visibility:auto] hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => props.onChoose(id)}
                >
                  <ProjectBadge project={project} />
                  <span class="flex min-w-0 flex-1 items-baseline gap-2">
                    <span class="min-w-0 truncate text-sm font-medium" dir="auto">
                      {project.title}
                    </span>
                    <span
                      class="min-w-16 flex-1 truncate text-xs text-muted-foreground"
                      dir="ltr"
                      data-tip={project.workspaceRoot}
                    >
                      {project.archivedAt != null ? "Archived · " : ""}
                      {project.workspaceRoot}
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
                </button>
              );
            }}
          </For>
        </SettingsSection>
      </Show>
    </>
  );
}
