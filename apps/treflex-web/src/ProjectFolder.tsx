import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import type { ProjectFolderDot } from "@t3tools/client-runtime/state/thread-list";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useInFlight, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";
import { Show, untrack } from "solid-js";

import { ProjectBadge } from "./brand";
import { copyText } from "./clipboard";
import { menuPoint } from "./contextMenuKey";
import Environment, {
  removeProject,
  newThread,
  openInFileManager,
  openMode,
  projectCommand,
} from "./Environment";
import {
  Archive,
  ArchiveX,
  ChevronRight,
  Copy,
  Ellipsis,
  EyeOff,
  FolderOpen,
  PenLine,
  Pin,
  PinOff,
  SquarePen,
  Trash2,
} from "./icons";
import type { IProjectCommand } from "./Infrastructure/commandEffects";
import type { IWireProject } from "./Infrastructure/wire";
import { unloadedCount } from "./olderSettled";
import Shell, {
  backgroundRows,
  type IProjectFolder,
  isAgentsTurn,
  type ISidebarStatus,
  sidebarRowThreadId,
  sidebarStatus,
  subagentRequests,
} from "./Shell";
import { RenameInput } from "./ThreadCard";
import { Button } from "./ui/Button";
import { MenuItem, MenuPopup, MenuSeparator } from "./ui/Menu";
import { stackedThreadToast, toastManager } from "./ui/toastStore";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";

const archivedToastId = (projectId: string) => `project-archived:${projectId}`;

export function ProjectMenu(props: {
  project: IWireProject;
  x: number;
  y: number;
  onRename: () => void;
  onRemove: () => void;
  onHide: () => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentOpenMode = useSelect(openMode, environment);
  const command = (command: IProjectCommand) =>
    dispatch(projectCommand, environment, props.project.id, command);
  const unarchive = (projectId: string) => {
    toastManager.close(archivedToastId(projectId));
    void dispatch(projectCommand, environment, projectId, { Kind: "unarchive" });
  };
  const archive = async () => {
    const { id, title } = props.project;
    if (!(await dispatch(projectCommand, environment, id, { Kind: "archive" }))) return;
    toastManager.add({
      ...stackedThreadToast({
        type: "success",
        title: `Archived ${title}`,
        description: "Threads and files are kept. Unarchive it any time in Settings → Projects.",
        timeout: 8_000,
        actionProps: { children: "Undo", onClick: () => unarchive(id) },
      }),
      id: archivedToastId(id),
    });
  };
  return (
    <MenuPopup
      anchor={{ X: props.x, Y: props.y }}
      side="bottom"
      align="start"
      sideOffset={0}
      label="Project actions"
      onClose={props.onClose}
    >
      <MenuItem onClick={() => dispatch(newThread, environment, props.project.id)}>
        <SquarePen />
        New thread
      </MenuItem>
      <MenuItem
        onClick={() =>
          void copyText(props.project.workspaceRoot).then((copied) => {
            if (!copied) {
              toastManager.add({
                type: "error",
                title: "Failed to copy path",
                description: "The browser refused the copy.",
              });
            }
          })
        }
      >
        <Copy />
        Copy path
      </MenuItem>
      <Show
        when={props.project.pinnedAt != null}
        fallback={
          <MenuItem onClick={() => command({ Kind: "pin" })}>
            <Pin />
            Pin project
          </MenuItem>
        }
      >
        <MenuItem onClick={() => command({ Kind: "unpin" })}>
          <PinOff />
          Unpin project
        </MenuItem>
      </Show>
      <MenuItem onClick={props.onRename}>
        <PenLine />
        Rename
      </MenuItem>
      <Show when={environmentOpenMode() === "local-exec"}>
        <MenuItem
          onClick={() => dispatch(openInFileManager, environment, props.project.workspaceRoot)}
        >
          <FolderOpen />
          Open in file manager
        </MenuItem>
      </Show>
      <MenuItem onClick={props.onHide}>
        <EyeOff />
        Hide project
      </MenuItem>
      <Show
        when={props.project.archivedAt != null}
        fallback={
          <MenuItem onClick={() => void archive()}>
            <Archive />
            Archive project
          </MenuItem>
        }
      >
        <MenuItem onClick={() => unarchive(props.project.id)}>
          <ArchiveX />
          Unarchive project
        </MenuItem>
      </Show>
      <MenuSeparator />
      <MenuItem variant="destructive" onClick={props.onRemove}>
        <Trash2 />
        Remove project
      </MenuItem>
    </MenuPopup>
  );
}

export function RemoveProjectDialog(props: { project: IWireProject; onClose: () => void }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const removing = useInFlight(removeProject, () => environmentState());
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  // Read once, as the dialog opens: the delete confirms exactly the threads this count showed.
  const plan = untrack(() => {
    const environmentId = EnvironmentId.make(environmentState().EnvironmentId);
    const sequence = shellState().LastSequence;
    const { confirmationMessage, confirmedThreads } = planProjectRemoval({
      members: [
        {
          id: ProjectId.make(props.project.id),
          environmentId,
          title: props.project.title,
          workspaceRoot: props.project.workspaceRoot,
          environmentLabel: environmentState().Label || null,
        },
      ],
      groupMemberCount: 1,
      hasOtherMembers: false,
      displayName: props.project.title,
      threads: Object.values(shellState().Threads).map((thread) => ({
        id: ThreadId.make(thread.id),
        environmentId,
        projectId: ProjectId.make(thread.projectId),
        lineage: thread.lineage,
      })),
      unloadedThreadCount: unloadedCount(
        shellState().OlderSettled,
        [props.project.id],
        Object.values(shellState().Threads),
      ),
      snapshotSequence: () => sequence,
    });
    const [title = "", ...rest] = confirmationMessage.split("\n");
    const { expectedThreadIds, snapshotSequence } = confirmedThreads({
      id: ProjectId.make(props.project.id),
      environmentId,
    });
    return {
      Title: title,
      Description: rest.join("\n"),
      Confirmed:
        expectedThreadIds === undefined || snapshotSequence === undefined
          ? {}
          : { ExpectedThreadIds: expectedThreadIds, SnapshotSequence: snapshotSequence },
    };
  });
  // Follows removeMembers in apps/web/src/components/settings/ProjectSettingsPanel.tsx.
  const confirm = async () => {
    const error = await dispatch(removeProject, environment, props.project.id, plan.Confirmed);
    if (typeof error === "string") {
      toastManager.add({
        type: "error",
        title: `Failed to remove "${props.project.title}"`,
        description: error,
      });
    }
    props.onClose();
  };
  return (
    <AlertDialog onClose={props.onClose}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{plan.Title}</AlertDialogTitle>
          <Show when={plan.Description}>
            {(description) => (
              <AlertDialogDescription class="whitespace-pre-line">
                {description()}
              </AlertDialogDescription>
            )}
          </Show>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
          <Button variant="destructive" disabled={removing()} onClick={() => void confirm()}>
            Confirm
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

const FOLDER_DOTS = {
  attention: { class: "bg-warning", label: "Needs you" },
  failed: { class: "bg-error", label: "Failed" },
  unread: { class: "bg-success", label: "Done" },
  working: { class: "bg-info", label: "Working" },
} as const;

const ASKS_YOU = new Set<ISidebarStatus>(["input", "action", "approval", "request", "limited"]);

// Follows resolveProjectFolderDot in packages/client-runtime/src/state/threadListLayout.ts, over the
// status each row shows here, which differs from stock's while background work runs.
export function folderDot(statuses: readonly ISidebarStatus[]): ProjectFolderDot | null {
  if (statuses.some((status) => ASKS_YOU.has(status))) return "attention";
  if (statuses.includes("failed")) return "failed";
  if (statuses.some(isAgentsTurn)) return "working";
  return statuses.includes("done") ? "unread" : null;
}

export function FolderHeader(props: {
  folder: IProjectFolder;
  open: boolean;
  renaming: boolean;
  draggable: boolean;
  onToggle: () => void;
  onMenu: (x: number, y: number) => void;
  onRenamed: (title: string | null) => void;
  onDragStart: (event: PointerEvent) => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const shell = useProvider(Shell);
  const shellSubagentRequests = useSelect(subagentRequests, shell);
  const title = () => props.folder.Project?.title ?? "Unknown project";
  const shellBackgroundRows = useSelect(backgroundRows, shell);
  const openThreadId = useSelect(sidebarRowThreadId, shell);
  // The open thread's row still shows under its closed folder.
  const hiddenThreads = () => props.folder.Threads.filter((thread) => thread.id !== openThreadId());
  const dot = () =>
    folderDot(
      hiddenThreads().map((thread) =>
        sidebarStatus(
          thread,
          shellSubagentRequests()[thread.id],
          undefined,
          shellBackgroundRows()[thread.id],
        ),
      ),
    );
  return (
    <li>
      <div
        class="group/folder mt-2 flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[0.8125rem] font-semibold text-sidebar-foreground select-none hover:bg-sidebar-row-hover data-thread-over:bg-sidebar-row-hover data-thread-over:ring-1 data-thread-over:ring-inset data-thread-over:ring-primary/70"
        data-folder-header
        role="button"
        tabindex="0"
        aria-expanded={props.open ? "true" : "false"}
        onClick={props.onToggle}
        onPointerDown={(event) => {
          if (!props.draggable || props.renaming) return;
          if ((event.target as Element).closest("button, input")) return;
          props.onDragStart(event);
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          props.onToggle();
        }}
        onContextMenu={(event) => {
          if (props.folder.Project === undefined) return;
          event.preventDefault();
          props.onMenu(event.clientX, event.clientY);
        }}
      >
        <ChevronRight class={props.open ? "size-3.5 rotate-90" : "size-3.5"} />
        <ProjectBadge project={props.folder.Project} size={12} />
        <Show
          when={props.renaming}
          fallback={
            <span class="truncate" data-tip={title()} data-tip-truncated data-tip-align="start">
              {title()}
            </span>
          }
        >
          <RenameInput title={title()} onDone={props.onRenamed} />
        </Show>
        <Show when={props.folder.Project?.pinnedAt != null}>
          <Pin class="size-3 flex-none text-sidebar-muted-foreground" />
        </Show>
        <Show when={props.folder.Project?.archivedAt != null}>
          <span
            class="flex-none text-sidebar-muted-foreground"
            role="img"
            aria-label="Archived"
            data-tip="Archived"
          >
            <Archive class="size-3" />
          </span>
        </Show>
        <Show when={!props.open && dot()}>
          {(shown) => (
            <span
              class={["size-1.5 flex-none rounded-full", FOLDER_DOTS[shown()].class]}
              role="img"
              aria-label={FOLDER_DOTS[shown()].label}
              data-folder-dot={shown()}
            />
          )}
        </Show>
        <span class="ml-auto flex flex-none items-center">
          <span class="tabular-nums group-hover/folder:hidden group-has-[button:focus]/folder:hidden pointer-coarse:hidden">
            {props.folder.Threads.length}
          </span>
          <Show when={props.folder.Project !== undefined}>
            <span class="inline-flex w-0 items-center gap-0.5 overflow-hidden group-hover/folder:-mr-1 group-hover/folder:w-auto group-focus-within/folder:-mr-1 group-focus-within/folder:w-auto pointer-coarse:-mr-1 pointer-coarse:w-auto">
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={`New thread in ${title()}`}
                data-tip="New thread"
                onClick={(event) => {
                  event.stopPropagation();
                  dispatch(newThread, environment, props.folder.ProjectId);
                }}
              >
                <SquarePen />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="Project actions"
                data-tip="Project actions"
                onClick={(event) => {
                  event.stopPropagation();
                  const at = menuPoint(event, "[data-folder-header]");
                  props.onMenu(at.X, at.Y);
                }}
              >
                <Ellipsis />
              </Button>
            </span>
          </Show>
        </span>
      </div>
    </li>
  );
}
