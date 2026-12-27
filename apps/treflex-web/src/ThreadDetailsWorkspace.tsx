import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import { Dynamic, type JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { checkout } from "./checkout";
import { copyText } from "./clipboard";
import {
  currentWorkspaceLabel,
  type IEnvMode,
  NEW_WORKTREE_LABEL,
  startedWorkspaceLabel,
} from "./draftWorkspace";
import Environment, { openInFileManager } from "./Environment";
import { ChevronDown, Copy, Folder, FolderGit, FolderGit2, History, Server } from "./icons";
import {
  answerLayout,
  chooseEnvMode,
  chooseWorktree,
  draftWorkspace,
  layoutApproval,
  offeredWorktree,
  worktreePending,
} from "./newThreadWorkspace";
import { ICON_ACTION, INERT_ROW, LABEL, ROW } from "./threadDetailsStyles";
import ThreadSession, { send } from "./ThreadSession";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button } from "./ui/Button";
import type { ISide } from "./ui/floating";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  openMenuFromKeys,
} from "./ui/Menu";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { Presence } from "./ui/Presence";
import { toastManager } from "./ui/toastStore";

const PREVIOUS_WORKTREE = "previous-worktree";

/** The thread's workspace as the card names it, for a started thread and a draft alike. */
function createWorkspace() {
  const session = useProvider(ThreadSession);
  const held = useSelect(checkout, session);
  const draft = useSelect(draftWorkspace, session);
  const pending = useSelect(worktreePending, session);
  const newWorktree = () => draft()?.SelectsBase === true || pending();
  const worktreePath = () => held()?.WorktreePath ?? null;
  return {
    draft,
    worktreePath,
    /** Null for a worktree that is still to be made. */
    path: () => (newWorktree() ? null : (held()?.Cwd ?? null)),
    label: () =>
      newWorktree()
        ? NEW_WORKTREE_LABEL
        : draft()?.OffersModes === true
          ? currentWorkspaceLabel(worktreePath())
          : startedWorkspaceLabel(worktreePath()),
    icon: () => (newWorktree() ? FolderGit2 : worktreePath() === null ? Folder : FolderGit),
  };
}

// Follows showWorkspaceContextMenu in apps/web/src/components/BranchToolbar.tsx.
function PathMenu(props: {
  path: string | null;
  children: (onContextMenu: (event: MouseEvent) => void) => JSX.Element;
}) {
  const [point, setPoint] = createSignal<{ X: number; Y: number } | null>(null);
  const copy = () => {
    if (props.path === null) return;
    void copyText(formatFilePathForClipboard(props.path)).then((copied) => {
      if (copied) return;
      toastManager.add({
        type: "error",
        title: "Failed to copy path",
        description: "The browser refused the copy.",
      });
    });
  };
  return (
    <>
      {props.children((event) => {
        if (props.path === null) return;
        event.preventDefault();
        event.stopPropagation();
        setPoint({ X: event.clientX, Y: event.clientY });
      })}
      <Presence when={point()} keyed>
        {(at) => (
          <MenuPopup anchor={at()} align="start" side="bottom" onClose={() => setPoint(null)}>
            <MenuItem onClick={copy}>
              <Copy />
              <MenuItemLabel>Copy full path</MenuItemLabel>
            </MenuItem>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

/** The machine the thread runs on, which also marks its workspace while that row is hidden. */
export function MachineRow(props: { badged: boolean; canOpen: boolean }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const workspace = createWorkspace();
  const session = useProvider(ThreadSession);
  const held = useSelect(checkout, session);
  const label = () => environmentState().Label || "This machine";
  return (
    <PathMenu path={workspace.path()}>
      {(onContextMenu) => (
        <div
          class={INERT_ROW}
          aria-label={`Run context: ${label()}${props.badged ? `, ${workspace.label()}` : ""}`}
          onContextMenu={onContextMenu}
        >
          <span
            class="relative inline-flex flex-none text-muted-foreground [&>svg:first-child]:size-4"
            data-tip={props.badged ? `${label()} · ${workspace.label()}` : undefined}
          >
            <Server />
            <Show when={props.badged}>
              <Dynamic
                component={workspace.icon()}
                class="absolute -end-1 -bottom-1 size-2.5 rounded-xs bg-popover"
                aria-hidden="true"
              />
            </Show>
          </span>
          <span class={LABEL}>{label()}</span>
          <Show when={props.canOpen && held()}>
            {(at) => (
              <button
                class={ICON_ACTION}
                aria-label="Open folder"
                data-tip="Open folder"
                onClick={() => void dispatch(openInFileManager, environment, at().Cwd)}
              >
                <Folder />
              </button>
            )}
          </Show>
        </div>
      )}
    </PathMenu>
  );
}

/** The details card's row. */
export const WorkspaceRow = () => (
  <WorkspaceControl
    class={ROW}
    inertClass={INERT_ROW}
    labelClass={LABEL}
    menuClass={() => "w-(--anchor-width)"}
  >
    <ChevronDown class="ml-auto" />
  </WorkspaceControl>
);

/**
 * Follows the "workspace" RunContextSelector in apps/web/src/components/BranchToolbar.tsx: a new
 * thread picks where it runs, and a started one says where it does.
 */
export function WorkspaceControl(props: {
  class: string;
  inertClass: string;
  labelClass: string;
  menuClass: (offersPrevious: boolean) => string;
  side?: ISide;
  /** Runs before the menu closes, so focus it places isn't taken back by the trigger. */
  onPick?: () => void;
  children?: JSX.Element;
}) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const workspace = createWorkspace();
  const previous = useSelect(offeredWorktree, session);
  const sending = useInFlight(send, () => sessionState());
  const [trigger, setTrigger] = createSignal<HTMLElement | null>(null);
  const several = () => sessionState().SeveralModels !== undefined;
  const tip = () =>
    workspace.draft()?.OffersModes === true && several()
      ? "Each model starts in its own worktree."
      : (workspace.path() ?? workspace.label());
  const choose = (value: string) => {
    const offered = previous();
    if (value !== PREVIOUS_WORKTREE) void dispatch(chooseEnvMode, session, value as IEnvMode);
    else if (offered !== null)
      void dispatch(chooseWorktree, session, offered.WorktreePath, offered.Branch);
    props.onPick?.();
  };
  return (
    <PathMenu path={workspace.path()}>
      {(onContextMenu) => (
        <Show
          when={workspace.draft()?.OffersModes === true && !several() && !sending()}
          fallback={
            <div
              class={props.inertClass}
              aria-label={`Workspace: ${workspace.label()}`}
              data-tip={tip()}
              onContextMenu={onContextMenu}
            >
              <Dynamic component={workspace.icon()} />
              <span class={props.labelClass}>{workspace.label()}</span>
            </div>
          }
        >
          <button
            type="button"
            class={props.class}
            aria-label={`Workspace: ${workspace.label()}`}
            aria-haspopup="menu"
            aria-expanded="false"
            data-tip={tip()}
            onClick={(event) => {
              const button = event.currentTarget;
              setTrigger((held) => (held === null ? button : null));
            }}
            onKeyDown={(event) => {
              const button = event.currentTarget;
              openMenuFromKeys(event, () => setTrigger(button));
            }}
            onContextMenu={onContextMenu}
          >
            <Dynamic component={workspace.icon()} />
            <span class={props.labelClass}>{workspace.label()}</span>
            {props.children}
          </button>
          <Presence when={trigger()} keyed>
            {(anchor) => (
              <MenuPopup
                anchor={anchor()}
                side={props.side ?? "bottom"}
                align="start"
                class={props.menuClass(previous() !== null)}
                onClose={() => setTrigger(null)}
              >
                <MenuGroup>
                  <MenuGroupLabel>Workspace</MenuGroupLabel>
                  <MenuRadioGroup
                    aria-label="Workspace"
                    value={workspace.draft()?.Mode ?? "local"}
                    onValueChange={choose}
                  >
                    <MenuRadioItem value="local" closeOnClick>
                      <span class="flex min-w-0 items-center gap-1.5">
                        <Dynamic
                          component={workspace.worktreePath() === null ? Folder : FolderGit}
                          class="size-3"
                        />
                        <span class="min-w-0 truncate">
                          {currentWorkspaceLabel(workspace.worktreePath())}
                        </span>
                      </span>
                    </MenuRadioItem>
                    <MenuRadioItem value="worktree" closeOnClick>
                      <span class="flex min-w-0 items-center gap-1.5">
                        <FolderGit2 class="size-3" />
                        <span class="min-w-0 truncate">{NEW_WORKTREE_LABEL}</span>
                      </span>
                    </MenuRadioItem>
                    <Show when={previous()}>
                      {(offered) => (
                        <MenuRadioItem value={PREVIOUS_WORKTREE} closeOnClick>
                          <span class="flex min-w-0 items-start gap-1.5">
                            <History class="mt-1 size-3" />
                            <span class="flex min-w-0 flex-col">
                              <span>Previous worktree</span>
                              <Show when={offered().Branch}>
                                {(branch) => (
                                  <span class="min-w-0 text-xs text-muted-foreground">
                                    <MiddleTruncate value={branch()} />
                                  </span>
                                )}
                              </Show>
                            </span>
                          </span>
                        </MenuRadioItem>
                      )}
                    </Show>
                  </MenuRadioGroup>
                </MenuGroup>
              </MenuPopup>
            )}
          </Presence>
        </Show>
      )}
    </PathMenu>
  );
}

const COMMAND_LABELS = {
  create: "Runs when a worktree thread starts, and when its folder is restored",
  remove: "Runs when a thread's worktree is removed",
};

/** Follows apps/web/src/components/WorktreeLayoutApprovalDialogHost.tsx. */
export function LayoutApprovalDialog() {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const pending = useSelect(layoutApproval, session);
  return (
    <Presence when={pending()}>
      {(entry) => {
        const respond = (approved: boolean) =>
          void dispatch(answerLayout, session, entry().id, approved);
        return (
          <AlertDialog onClose={() => respond(false)}>
            <AlertDialogPopup size="2xl">
              <AlertDialogHeader>
                <AlertDialogTitle>Let this project run its worktree commands?</AlertDialogTitle>
                <AlertDialogDescription>
                  {entry().request.ProjectTitle} sets up worktree threads with its own commands from{" "}
                  <code>t3.json</code>. They run on this environment's machine with your
                  permissions, outside any agent sandbox. You are asked again whenever their text
                  changes.
                </AlertDialogDescription>
                <div class="flex flex-col gap-3 pt-2 text-left">
                  <For each={entry().request.Commands}>
                    {(command) => (
                      <div class="flex min-w-0 flex-col gap-1">
                        <span class="text-xs text-muted-foreground">
                          {COMMAND_LABELS[command.Kind]}
                        </span>
                        <pre class="max-h-48 overflow-auto rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                          {command.Command}
                        </pre>
                      </div>
                    )}
                  </For>
                </div>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button onClick={() => respond(true)}>Approve and continue</Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        );
      }}
    </Presence>
  );
}
