// Follows ProjectRepositoriesSettings.tsx and ProjectWorktreeLayoutSettings.tsx in
// apps/web/src/components/settings.
import type { JSX } from "@solidjs/web";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import {
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath,
} from "@t3tools/client-runtime/state/filesystem";
import {
  appendBrowsePathSegment,
  ensureBrowseDirectoryPath,
  getBrowseParentPath,
  isScratchProject,
  suggestedTrackedFolders,
} from "@t3tools/client-runtime/state/projects";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  type ManagedPolicySummary,
  PROJECT_TRACKED_FOLDERS_MAX,
  type ProjectTrackedFolder,
  sessionGrantsScope,
  type WorkspaceFolderState,
  type WorktreeLayoutCommand,
} from "@t3tools/contracts";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { browsePlatform } from "./addProjectPaths";
import { PRESS_GUARD_MS } from "./ChildThreadApprovals";
import Environment, { projectCommand } from "./Environment";
import FolderPicker, { browse, emptyFolderPicker } from "./folderPicker";
import { Folder, Plus } from "./icons";
import type { IWireProject } from "./Infrastructure/wire";
import {
  addTrackedFolder,
  changeLayoutApproval,
  ProjectFolders,
  readFolders,
  readLayout,
  scanFolders,
  unreadFolders,
  unreadLayout,
  WorktreeLayout,
} from "./projectFolders";
import { PROJECT_REPOSITORIES_ID } from "./settingsPages";
import { SettingsRowFrame, SettingsSection } from "./SettingsView";
import { useRowConnection } from "./ThreadCard";
import { LAYOUT_COMMAND_LABELS } from "./ThreadDetailsWorkspace";
import { resolveTrackedFolderInput, trackedFolderDisplayPath } from "./trackedFolders";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";
import { Presence } from "./ui/Presence";
import { raisesKeyboard } from "./ui/touch";

const BROWSE_SUGGESTION_LIMIT = 100;

const FOLDER_STATE_LABELS: Record<WorkspaceFolderState, string> = {
  git: "Git repository",
  plain: "Folder",
  missing: "Missing",
};

const COMMAND_TITLES = { create: "Create command", remove: "Remove command" };

type IShownFolder = ProjectTrackedFolder & { state?: WorkspaceFolderState };

function useScratch(project: () => IWireProject) {
  const environmentState = useEntity(useProvider(Environment));
  return () =>
    isScratchProject(
      project() as Parameters<typeof isScratchProject>[0],
      environmentState().Replica.Config?.scratchWorkspaceRoot ?? null,
    );
}

/** Whether the server can be asked now, and what this session may ask it. */
function useAccess() {
  const environmentState = useEntity(useProvider(Environment));
  const connection = useRowConnection();
  const connected = () => connection() === "connected";
  const grants = (scope: Parameters<typeof sessionGrantsScope>[1]) =>
    sessionGrantsScope(environmentState().Session, scope);
  return {
    connected,
    grants,
    canRead: () => connected() && grants(AuthFilesystemReadScope),
  };
}

/** The project's repositories and the folders added to it from elsewhere. */
export function ProjectRepositories(props: { project: IWireProject }) {
  const scratch = useScratch(() => props.project);
  return (
    <Show when={!scratch()}>
      <SettingsSection title="Repositories">
        <Repositories project={props.project} />
      </SettingsSection>
    </Show>
  );
}

function Repositories(props: { project: IWireProject }) {
  const projectId = untrack(() => props.project.id);
  const root = untrack(() => props.project.workspaceRoot);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const access = useAccess();
  const found = useProvider(ProjectFolders, unreadFolders);
  const foundState = useEntity(found);
  const reading = useInFlight(readFolders, () => foundState());
  const read = () => dispatch(readFolders, found, environmentState().EnvironmentId, projectId);
  createEffect(access.canRead, (can) => {
    if (!can) return;
    void read();
    void dispatch(scanFolders, found, environmentState().EnvironmentId, root);
  });
  const folders = createMemo(
    (): readonly IShownFolder[] => foundState().Folders ?? props.project.trackedFolders ?? [],
  );
  const suggested = createMemo(() => suggestedTrackedFolders(folders(), foundState().Scanned));
  const [saving, setSaving] = createSignal(false);
  const [adding, setAdding] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  const busy = () => saving() || reading();
  const disabled = () =>
    !access.grants(AuthOrchestrationOperateScope) || !access.connected() || busy();

  const save = async (command: Parameters<typeof projectCommand>[2]) => {
    setSaving(true);
    const saved = await dispatch(projectCommand, environment, projectId, command);
    if (saved === true && untrack(access.canRead)) await read();
    setSaving(false);
  };
  const addFromDialog = async (folder: ProjectTrackedFolder) => {
    setSaving(true);
    setRefusal(null);
    const refused = (await dispatch(addTrackedFolder, environment, projectId, folder)) ?? null;
    if (refused === null && untrack(access.canRead)) await read();
    setSaving(false);
    setRefusal(refused);
    if (refused === null) setAdding(false);
  };

  return (
    <>
      <SettingsRowFrame
        settingId={PROJECT_REPOSITORIES_ID}
        title={environmentState().Label}
        description={<span dir="ltr">{root}</span>}
        control={
          <Button
            size="xs"
            variant="outline"
            disabled={disabled() || folders().length >= PROJECT_TRACKED_FOLDERS_MAX}
            onClick={() => {
              setRefusal(null);
              setAdding(true);
            }}
          >
            <Plus class="size-3.5" />
            Add folder
          </Button>
        }
      />
      <Show when={folders().length === 0}>
        <p class="m-0 px-4 py-2.5 text-sm text-muted-foreground">
          Repositories inside this folder are part of the project as soon as they are there. Add a
          folder to bring in one from somewhere else.
        </p>
      </Show>
      <For each={folders()} keyed={(folder) => folder.path}>
        {(folder) => (
          <FolderRow
            folder={folder()}
            root={root}
            badge={
              <Show when={folder().state}>
                {(state) => (
                  <Badge size="sm" variant={state() === "missing" ? "warning" : "outline"}>
                    {FOLDER_STATE_LABELS[state()]}
                  </Badge>
                )}
              </Show>
            }
            control={
              // A repository inside the project folder is there for as long as it is on disk.
              <Show when={folder().discovered !== true}>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={disabled()}
                  aria-label={`Remove ${folder().name} from the project`}
                  onClick={() => void save({ Kind: "untrackFolder", Path: folder().path })}
                >
                  Remove
                </Button>
              </Show>
            }
          />
        )}
      </For>
      <For each={suggested()} keyed={(folder) => folder.path}>
        {(folder) => (
          <FolderRow
            folder={folder()}
            root={root}
            muted
            badge={
              <Badge size="sm" variant="outline">
                In workspace file
              </Badge>
            }
            control={
              <Button
                size="xs"
                variant="ghost"
                disabled={disabled()}
                aria-label={`Add ${folder().name} to the project`}
                onClick={() => void save({ Kind: "trackFolder", Folder: folder() })}
              >
                Add
              </Button>
            }
          />
        )}
      </For>
      <Show when={foundState().Error}>
        {(error) => (
          <p role="alert" class="m-0 px-4 py-2.5 text-xs text-warning-foreground">
            {error()}
          </p>
        )}
      </Show>
      <Presence when={adding()}>
        {() => (
          <AddFolderDialog
            root={root}
            canBrowse={access.canRead()}
            busy={busy()}
            refusal={refusal()}
            onEdit={() => setRefusal(null)}
            onAdd={(folder) => void addFromDialog(folder)}
            onClose={() => setAdding(false)}
          />
        )}
      </Presence>
    </>
  );
}

function FolderRow(props: {
  folder: ProjectTrackedFolder;
  root: string;
  muted?: boolean;
  badge: JSX.Element;
  control: JSX.Element;
}) {
  return (
    <SettingsRowFrame
      title={
        <span class="flex min-w-0 items-center gap-2">
          <span
            class={
              props.muted === true ? "min-w-0 truncate text-muted-foreground" : "min-w-0 truncate"
            }
            dir="auto"
          >
            {props.folder.name}
          </span>
          {props.badge}
        </span>
      }
      description={
        <code class="block max-w-full truncate font-mono" dir="ltr">
          {trackedFolderDisplayPath(props.folder.path, props.root)}
        </code>
      }
      control={props.control}
    />
  );
}

const PICKER_ROW =
  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none hover:bg-muted/50 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";
const PICKER_NOTE = "m-0 px-2 py-1.5 text-sm text-muted-foreground";

/** The caret goes after the path, for the folder's name to follow it. */
function focusPathEnd(popup: HTMLElement): HTMLElement | null {
  if (raisesKeyboard()) return null;
  const field = popup.querySelector("input");
  field?.setSelectionRange(field.value.length, field.value.length);
  return field;
}

function AddFolderDialog(props: {
  root: string;
  canBrowse: boolean;
  busy: boolean;
  /** Why the server wouldn't add the folder. */
  refusal: string | null;
  onEdit: () => void;
  onAdd: (folder: ProjectTrackedFolder) => void;
  onClose: () => void;
}) {
  const root = untrack(() => props.root);
  const inputId = createUniqueId();
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const picker = useProvider(FolderPicker, emptyFolderPicker);
  const pickerState = useEntity(picker);
  const platform = () =>
    browsePlatform(environmentState().Replica.Config?.environment.platform.os ?? "");
  const pathOf = (text: string) => getFilesystemBrowsePath(text, platform(), props.canBrowse);
  // Repositories next to the project folder are the common case, so the listing starts there.
  const [query, setQuery] = createSignal(
    getBrowseParentPath(root) ?? ensureBrowseDirectoryPath(root),
  );
  const path = createMemo(() => pathOf(query()));
  const wanted = (held: ReturnType<typeof pathOf>) => (held.isBrowsing ? held.directoryPath : "");
  const list = (text: string) => {
    const directory = wanted(pathOf(text));
    if (directory !== "" && directory !== pickerState().Path)
      void dispatch(browse, picker, environmentState().EnvironmentId, directory, root);
  };
  onSettled(() => list(query()));
  const change = (text: string) => {
    setQuery(text);
    props.onEdit();
    list(text);
  };
  const listed = () => pickerState().Path === wanted(path());
  const listing = () => (listed() ? pickerState().Listing : null);
  const error = () => (listed() ? pickerState().Error : null);
  const entries = createMemo(() =>
    filterFilesystemBrowseEntries(listing()?.Entries ?? [], path().filterQuery),
  );
  const folder = () =>
    resolveTrackedFolderInput({
      query: query(),
      listedDirectoryPath: listing()?.ParentPath ?? null,
      exactEntryPath: entries().exactEntry?.fullPath ?? null,
      platform: platform(),
    });
  const parent = () => (path().canBrowseUp ? path().parentPath : null);
  const hidden = () => Math.max(0, entries().visibleEntries.length - BROWSE_SUGGESTION_LIMIT);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const chosen = folder();
    if (chosen !== null && !props.busy) props.onAdd(chosen);
  };
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup initialFocus={focusPathEnd}>
        <form class="flex min-h-0 flex-col" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Add folder</DialogTitle>
            <DialogDescription>
              Track a repository or folder anywhere on this project's machine.
            </DialogDescription>
            <div class="flex flex-col gap-2 pt-1">
              <Label for={inputId}>Folder path</Label>
              <Input
                id={inputId}
                font="mono"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                placeholder="/path/to/repository"
                value={query()}
                onInput={(event) => change(event.currentTarget.value)}
              />
              <Show when={props.refusal}>
                {(text) => (
                  <p role="alert" class="m-0 text-sm text-destructive">
                    {text()}
                  </p>
                )}
              </Show>
            </div>
          </DialogHeader>
          <DialogPanel>
            <div class="-mx-2 flex min-h-40 flex-col">
              <Show when={parent()}>
                {(up) => (
                  <button type="button" class={PICKER_ROW} onClick={() => change(up())}>
                    <Folder class="size-4 shrink-0 text-muted-foreground" />
                    ..
                  </button>
                )}
              </Show>
              <For each={entries().visibleEntries.slice(0, BROWSE_SUGGESTION_LIMIT)}>
                {(entry) => (
                  <button
                    type="button"
                    class={PICKER_ROW}
                    onClick={() =>
                      change(appendBrowsePathSegment(path().directoryPath, entry.name))
                    }
                  >
                    <Folder class="size-4 shrink-0 text-muted-foreground" />
                    <span class="min-w-0 truncate" dir="auto">
                      {entry.name}
                    </span>
                  </button>
                )}
              </For>
              <Switch>
                <Match when={error()}>
                  {(text) => (
                    <p role="alert" class={PICKER_NOTE}>
                      {text()}
                    </p>
                  )}
                </Match>
                <Match when={wanted(path()) !== "" && listing() === null}>
                  <p role="status" class={PICKER_NOTE}>
                    Loading folders…
                  </p>
                </Match>
                <Match when={hidden() > 0}>
                  <p class="m-0 px-2 py-1.5 text-xs text-muted-foreground">
                    {hidden()} more. Keep typing to narrow the list.
                  </p>
                </Match>
                <Match when={!props.canBrowse}>
                  <p class={PICKER_NOTE}>
                    This connection cannot browse folders. Enter an absolute path.
                  </p>
                </Match>
              </Switch>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={folder() === null || props.busy}>
              Add folder
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** The worktree commands the project's `t3.json` declares, and whether they may run. */
export function ProjectWorktreeLayout(props: { project: IWireProject }) {
  const scratch = useScratch(() => props.project);
  return (
    <Show when={!scratch()}>
      <LayoutCommands project={props.project} />
    </Show>
  );
}

/**
 * Ignores a press until its command has stayed the same, and in the same place on the page, for a
 * moment: the press was aimed at what was there before.
 */
function ApprovalButton(props: {
  command: WorktreeLayoutCommand;
  disabled: boolean;
  onPress: (command: WorktreeLayoutCommand) => void;
}) {
  let button!: HTMLButtonElement;
  let changedAt = Infinity;
  createEffect(
    () => `${props.command.approved}\n${props.command.command}`,
    () => {
      changedAt = performance.now();
    },
  );
  onSettled(() => {
    const page = button.closest("section")?.parentElement;
    if (page == null) return;
    const place = () => button.getBoundingClientRect().top - page.getBoundingClientRect().top;
    let top = place();
    const observer = new ResizeObserver(() => {
      const now = place();
      if (now === top) return;
      top = now;
      changedAt = performance.now();
    });
    observer.observe(page);
    return () => observer.disconnect();
  });
  return (
    <Button
      ref={button}
      size="xs"
      variant={props.command.approved ? "ghost" : "outline"}
      disabled={props.disabled}
      aria-label={
        props.command.approved
          ? `Revoke approval of the ${props.command.kind} command`
          : `Approve the ${props.command.kind} command`
      }
      onClick={() => {
        if (performance.now() - changedAt >= PRESS_GUARD_MS) props.onPress(props.command);
      }}
    >
      {props.command.approved ? "Revoke" : "Approve"}
    </Button>
  );
}

function LayoutCommands(props: { project: IWireProject }) {
  const projectId = untrack(() => props.project.id);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const access = useAccess();
  const layout = useProvider(WorktreeLayout, unreadLayout);
  const layoutState = useEntity(layout);
  const reading = useInFlight(readLayout, () => layoutState());
  const read = () => dispatch(readLayout, layout, environmentState().EnvironmentId, projectId);
  createEffect(access.canRead, (can) => {
    if (can) void read();
  });
  const [saving, setSaving] = createSignal(false);
  const canApprove = () => access.grants(AuthTerminalOperateScope);
  const denial = () =>
    managedCapabilityDenial(
      environmentState().Replica.Config?.managedPolicy as ManagedPolicySummary | undefined,
      "worktreeLayoutCommands",
    );
  const commands = () => layoutState().Commands ?? [];
  const unreadable = () => (layoutState().Commands === null ? layoutState().Error : null);

  const change = async (command: WorktreeLayoutCommand) => {
    setSaving(true);
    await dispatch(changeLayoutApproval, environment, projectId, {
      Kind: command.kind,
      Command: command.approved ? null : command.command,
    });
    await read();
    setSaving(false);
  };

  return (
    <Switch>
      <Match when={unreadable()}>
        {(error) => (
          <SettingsSection title="Worktree layout">
            <SettingsRowFrame
              title="Could not load the worktree layout commands"
              description={error()}
              control={
                <Button
                  size="xs"
                  variant="outline"
                  disabled={reading()}
                  onClick={() => void read()}
                >
                  Retry
                </Button>
              }
            />
          </SettingsSection>
        )}
      </Match>
      <Match when={commands().length > 0}>
        <SettingsSection title="Worktree layout">
          <p class="m-0 px-4 py-2.5 text-xs text-muted-foreground">
            <Show
              when={denial()}
              fallback={
                <>
                  This project's <code>t3.json</code> sets up worktree threads with its own
                  commands. They run on this environment's machine with your permissions, and only
                  as approved here: a command whose text changes needs approval again.
                </>
              }
            >
              {(reason) => reason()}
            </Show>
          </p>
          <For each={commands()} keyed={(command) => command.kind}>
            {(command) => (
              <SettingsRowFrame
                title={
                  <>
                    {COMMAND_TITLES[command().kind]}
                    <Switch
                      fallback={
                        <Badge size="sm" variant="warning">
                          Needs approval
                        </Badge>
                      }
                    >
                      <Match when={denial() !== undefined}>
                        <Badge size="sm" variant="outline">
                          Off
                        </Badge>
                      </Match>
                      <Match when={command().approved}>
                        <Badge size="sm" variant="success">
                          Approved
                        </Badge>
                      </Match>
                    </Switch>
                  </>
                }
                description={LAYOUT_COMMAND_LABELS[command().kind]}
                control={
                  <ApprovalButton
                    command={command()}
                    disabled={
                      !canApprove() ||
                      !access.connected() ||
                      saving() ||
                      reading() ||
                      (!command().approved && denial() !== undefined)
                    }
                    onPress={(shown) => void change(shown)}
                  />
                }
              >
                <pre class="mt-2 mb-3 max-h-48 overflow-auto rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                  {command().command}
                </pre>
              </SettingsRowFrame>
            )}
          </For>
          <Show when={!canApprove()}>
            <p class="m-0 px-4 py-2.5 text-xs text-muted-foreground">
              This connection cannot approve commands. Use a client that can use the terminal.
            </p>
          </Show>
          <Show when={layoutState().Error}>
            {(error) => (
              <p role="alert" class="m-0 px-4 py-2.5 text-xs text-warning-foreground">
                {error()}
              </p>
            )}
          </Show>
        </SettingsSection>
      </Match>
    </Switch>
  );
}
