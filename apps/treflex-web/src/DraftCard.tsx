import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { ProjectBadge } from "./brand";
import { copyText } from "./clipboard";
import { discardDraft, draftPreview } from "./Drafts";
import Environment, { selectThread } from "./Environment";
import { Copy, SquarePen, Trash2, X } from "./icons";
import type { INewThreadDraft } from "./Infrastructure/draftMemory";
import { MenuItem, MenuPopup, MenuSeparator } from "./ui/Menu";
import { toastManager } from "./ui/toastStore";
import { longPress, useSidebarSheet } from "./viewport";

// Follows SidebarDraftRow in apps/web/src/components/sidebar/SidebarDraftBlock.tsx.
export function DraftCard(props: {
  draft: INewThreadDraft;
  onMenu: (x: number, y: number) => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const sidebar = useSidebarSheet();
  const project = () => environmentState().Replica.Shell.Projects[props.draft.ProjectId];
  const selected = () => environmentState().Local.SelectedThreadId === props.draft.ThreadId;
  const preview = () => draftPreview(props.draft);
  const press = longPress((x, y) => props.onMenu(x, y));
  const open = () => {
    sidebar.choseThread();
    void dispatch(selectThread, environment, props.draft.ThreadId);
  };
  return (
    <li>
      <div
        class="group/card block w-full cursor-pointer rounded-md bg-warning/4 px-2.5 py-2 text-left hover:bg-warning/8 focus-visible:bg-warning/8 data-selected:bg-sidebar-row-active data-selected:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--sidebar-border)_70%,transparent)] [@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-touch-callout:none]"
        role="button"
        tabindex="0"
        aria-label={[preview(), "Unsent draft", project()?.title].filter(Boolean).join(", ")}
        aria-current={selected() ? "page" : undefined}
        data-selected={selected() ? "" : undefined}
        onClick={() => {
          if (!press.swallowsClick()) open();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          open();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onMenu(event.clientX, event.clientY);
        }}
        onPointerDown={press.onPointerDown}
        onPointerMove={press.onPointerMove}
        onPointerUp={press.onPointerUp}
        onPointerCancel={press.onPointerCancel}
      >
        <span class="flex h-5 min-w-0 items-center gap-1.5">
          <SquarePen class="size-3 shrink-0 text-warning-foreground" />
          <ProjectBadge project={project()} />
          <span class="min-w-0 flex-1 truncate text-[0.75rem] leading-4 text-secondary-label">
            {project()?.title}
          </span>
          <button
            type="button"
            class="pointer-events-none inline-flex flex-none cursor-pointer items-center rounded-md border-0 bg-transparent px-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:hover)]:group-hover/card:pointer-events-auto [@media(hover:hover)]:group-hover/card:opacity-100"
            aria-label="Discard draft"
            data-tip="Discard draft"
            onClick={(event) => {
              event.stopPropagation();
              void dispatch(discardDraft, environment, props.draft.ThreadId);
            }}
          >
            <X class="size-3" />
          </button>
        </span>
        <span class="mt-1 block truncate text-[0.875rem] leading-5 font-medium text-sidebar-foreground">
          {preview()}
        </span>
      </div>
    </li>
  );
}

// Follows buildDraftActionMenuItems in apps/web/src/components/threadActionMenu.logic.ts.
export function DraftMenu(props: {
  draft: INewThreadDraft;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const copyPath = async () => {
    const project = environmentState().Replica.Shell.Projects[props.draft.ProjectId];
    if (project === undefined || (await copyText(project.workspaceRoot))) return;
    toastManager.add({
      type: "error",
      title: "Failed to copy path",
      description: "The browser refused the copy.",
    });
  };
  return (
    <MenuPopup
      anchor={{ X: props.x, Y: props.y }}
      side="bottom"
      align="start"
      sideOffset={0}
      label="Draft actions"
      onClose={props.onClose}
    >
      <MenuItem onClick={() => void copyPath()}>
        <Copy />
        Copy path
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        variant="destructive"
        onClick={() => void dispatch(discardDraft, environment, props.draft.ThreadId)}
      >
        <Trash2 />
        Discard draft
      </MenuItem>
    </MenuPopup>
  );
}
