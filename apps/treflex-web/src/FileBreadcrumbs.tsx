import { projectEntryPath, projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { isHostPath } from "@t3tools/shared/path";
import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";

import {
  breadcrumbPathOf,
  fileBreadcrumbs,
  folderMenuEntries,
  type IFileCrumb,
  isListableHostFolder,
} from "./filePath";
import { parentFolder } from "./FileTree";
import { ArrowLeft, ChevronRight, Folder } from "./icons";
import { type IFileEntry, listEntriesEffect } from "./Infrastructure/commandEffects";
import { ServerError } from "./Infrastructure/serverError";
import { FileIcon } from "./Markdown";
import {
  MenuGroup,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { ScrollArea } from "./ui/ScrollArea";
import { Spinner } from "./ui/Spinner";

// Follows apps/web/src/components/files/FileBreadcrumbs.tsx, and the crumb scroll in
// FilePreviewPanel.tsx.

const CRUMB = "max-w-40 truncate rounded-sm px-0.5";
const CRUMB_LINK =
  "relative cursor-pointer text-left outline-none pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const CHEVRON =
  "relative mx-0.5 flex h-5 w-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground/60 outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-3 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-expanded:bg-accent aria-expanded:text-foreground";

interface IFolderMenu extends Entity<IFolderMenu> {
  Folder: string;
  /** Null until the folder's first listing. */
  Entries: IFileEntry[] | null;
  Truncated: boolean;
  Failed: boolean;
  Loading: boolean;
}

const FolderMenu = createProvider<IFolderMenu>("FolderMenu", { component: true });

const listFolder = action(
  function* listFolder(
    draft: IFolderMenu,
    environmentId: string,
    cwd: string,
    folder: string,
  ): OpenGenerator {
    if (draft.Folder !== folder) {
      draft.Folder = folder;
      draft.Entries = null;
    }
    draft.Failed = false;
    draft.Loading = true;
    const [failure, listing] = yield* open(
      attempt(
        listEntriesEffect({ EnvironmentId: environmentId, Cwd: cwd, Folder: folder }),
        ServerError,
      ),
    );
    draft.Loading = false;
    draft.Failed = failure !== null;
    if (failure) return;
    draft.Entries = folderMenuEntries(
      listing.Entries.filter((entry) => parentFolder(entry.path) === folder),
    );
    draft.Truncated = listing.Truncated;
  },
  { whileRunning: "restart" },
);

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

interface IBreadcrumbProps {
  environmentId: string;
  cwd: string;
  projectName: string;
  /** The path shown; "" is the workspace folder. */
  path: string;
  /** The deepest path shown, which goes past `path` after going up. */
  trail: string;
  onFolder: (path: string) => void;
  onFile: (path: string) => void;
}

function FolderContents(props: IBreadcrumbProps & { crumb: IFileCrumb }) {
  const menu = useProvider(FolderMenu, () => ({
    Folder: "",
    Entries: null,
    Truncated: false,
    Failed: false,
    Loading: false,
  }));
  const menuState = useEntity(menu);
  const dispatch = useDispatch();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const [content, setContent] = createSignal<HTMLElement>();
  const root = () => projectEntryPath(props.crumb.Path);
  const shown = () => projectEntryPath(props.path);
  const list = (folder: string) =>
    void dispatch(listFolder, menu, props.environmentId, props.cwd, folder);
  const show = (trigger: HTMLElement) => {
    list(root());
    setAnchor(trigger);
  };
  const back = () => (menuState().Folder === root() ? null : parentFolder(menuState().Folder));
  // Going into a folder removes the row that had focus, and the menu's keys go with it.
  createEffect(
    () => [content(), menuState().Folder, menuState().Entries] as const,
    ([element]) => {
      const popup = element?.closest<HTMLElement>("[role=menu]");
      if (popup != null && !popup.contains(document.activeElement))
        popup.focus({ preventScroll: true });
    },
  );
  return (
    <>
      <button
        type="button"
        class={CHEVRON}
        aria-label={`Browse ${props.crumb.Label}`}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        onClick={(event) => {
          if (anchor() === null) show(event.currentTarget);
          else setAnchor(null);
        }}
        onKeyDown={(event) => openMenuFromKeys(event, () => show(event.currentTarget))}
      >
        <ChevronRight class="size-3.5" />
      </button>
      <Presence when={anchor()} keyed>
        {(trigger) => (
          <MenuPopup
            anchor={trigger()}
            align="start"
            side="bottom"
            label={`Files in ${props.crumb.Label}`}
            onClose={() => setAnchor(null)}
          >
            <div
              ref={setContent}
              onKeyDown={(event) => {
                const folder = back();
                if (event.key !== "ArrowLeft" || folder === null) return;
                event.preventDefault();
                event.stopPropagation();
                list(folder);
              }}
            >
              <Show when={back() !== null}>
                <MenuItem closeOnClick={false} onClick={() => list(back() ?? root())}>
                  <ArrowLeft />
                  <span class="truncate">Back to {nameOf(back() ?? "") || props.projectName}</span>
                </MenuItem>
                <MenuSeparator />
              </Show>
              <MenuGroup>
                <Switch>
                  <Match when={menuState().Entries === null && !menuState().Failed}>
                    <MenuItem disabled>
                      <Spinner />
                      Loading folder…
                    </MenuItem>
                  </Match>
                  <Match when={menuState().Entries === null}>
                    <MenuItem closeOnClick={false} onClick={() => list(menuState().Folder)}>
                      <RefreshIcon />
                      <span class="min-w-0 flex-1 truncate">Retry loading folder</span>
                    </MenuItem>
                  </Match>
                  <Match when={menuState().Entries?.length === 0}>
                    <MenuItem disabled>
                      {menuState().Truncated
                        ? "No entries from this folder are available in the partial workspace index."
                        : "This folder is empty."}
                    </MenuItem>
                  </Match>
                  <Match when={menuState().Entries}>
                    <MenuRadioGroup
                      value={shown()}
                      onValueChange={(path) => {
                        setAnchor(null);
                        props.onFile(projectPanelPath(path));
                      }}
                    >
                      <For each={menuState().Entries ?? []}>
                        {(entry) => (
                          <Show
                            when={entry.kind === "directory"}
                            fallback={
                              <MenuRadioItem
                                value={entry.path}
                                closeOnClick
                                aria-current={entry.path === shown() ? "page" : undefined}
                              >
                                <span class="flex min-w-0 items-center gap-2">
                                  <FileIcon path={entry.path} class="size-4" />
                                  <EntryName entry={entry} />
                                </span>
                              </MenuRadioItem>
                            }
                          >
                            <MenuItem closeOnClick={false} onClick={() => list(entry.path)}>
                              <Folder />
                              <EntryName entry={entry} />
                              <ChevronRight />
                            </MenuItem>
                          </Show>
                        )}
                      </For>
                    </MenuRadioGroup>
                  </Match>
                </Switch>
              </MenuGroup>
              <Show when={menuState().Entries !== null && menuState().Failed}>
                <MenuSeparator />
                <MenuItem closeOnClick={false} onClick={() => list(menuState().Folder)}>
                  <RefreshIcon refreshing={menuState().Loading} />
                  Refresh failed. Retry
                </MenuItem>
              </Show>
              <Show when={menuState().Truncated}>
                <MenuSeparator />
                <MenuItem disabled>Some workspace entries are not shown.</MenuItem>
              </Show>
            </div>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

function EntryName(props: { entry: IFileEntry }) {
  return (
    <span
      dir="ltr"
      class={["min-w-0 flex-1 truncate", { "text-muted-foreground": props.entry.ignored === true }]}
      data-tip={props.entry.path}
      data-tip-side="right"
    >
      {nameOf(props.entry.path)}
    </span>
  );
}

export function FileBreadcrumbs(props: IBreadcrumbProps) {
  const host = () => isHostPath(props.path);
  const crumbs = () => fileBreadcrumbs(props.projectName, props.trail);
  const current = () => crumbs().findIndex((crumb) => crumb.Path === breadcrumbPathOf(props.path));
  const [list, setList] = createSignal<HTMLOListElement>();
  // The deepest crumb shows when it fits, but never at the cost of the current one.
  createEffect(
    () => [list(), crumbs(), current()] as const,
    ([element]) => {
      if (element === undefined) return;
      const shown = () => element.querySelector("[aria-current='page']");
      element.lastElementChild?.scrollIntoView({ block: "nearest", inline: "end" });
      shown()?.scrollIntoView({ block: "nearest", inline: "nearest" });
      const viewport = element.closest("[data-slot=scroll-area-viewport]");
      if (viewport === null) return;
      // Actions that appear once the file loads narrow the crumbs. Only a shrink that clips the
      // current crumb scrolls, so someone who scrolled away from it keeps their place.
      let width = viewport.getBoundingClientRect().width;
      const observer = new ResizeObserver(() => {
        const bounds = viewport.getBoundingClientRect();
        const crumb = shown()?.getBoundingClientRect();
        if (
          crumb !== undefined &&
          bounds.width < width &&
          crumb.left >= bounds.left - 1 &&
          crumb.right <= bounds.left + width + 1 &&
          crumb.right > bounds.right + 1
        )
          shown()?.scrollIntoView({ block: "nearest", inline: "nearest" });
        width = bounds.width;
      });
      observer.observe(viewport);
      return () => observer.disconnect();
    },
  );
  return (
    <ScrollArea radius="none" hideScrollbars scrollFade class="min-w-0 flex-1">
      <nav aria-label="File path" class="flex h-full w-max min-w-full items-center text-xs">
        <ol ref={setList} class="flex items-center">
          <For each={crumbs()}>
            {(crumb, index) => (
              <li class="flex min-w-0 shrink-0 items-center">
                <Show
                  when={index() !== current() && (!host() || isListableHostFolder(crumb.Path))}
                  fallback={
                    <span
                      class={`block text-muted-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground ${CRUMB}`}
                      aria-current={index() === current() ? "page" : undefined}
                      data-tip={crumb.Path || props.projectName}
                    >
                      {crumb.Label}
                    </span>
                  }
                >
                  <button
                    type="button"
                    class={`${CRUMB_LINK} ${index() > current() ? "text-muted-foreground/70" : "text-muted-foreground"}`}
                    data-tip={crumb.Path || props.projectName}
                    onClick={() => props.onFolder(crumb.Path)}
                  >
                    <span class={`block ${CRUMB}`}>{crumb.Label}</span>
                  </button>
                </Show>
                <Show when={index() < crumbs().length - 1}>
                  <Show
                    when={!host()}
                    fallback={
                      <ChevronRight
                        aria-hidden="true"
                        class="mx-1 size-3.5 shrink-0 text-muted-foreground/60"
                      />
                    }
                  >
                    <FolderContents {...props} crumb={crumb} />
                  </Show>
                </Show>
              </li>
            )}
          </For>
        </ol>
      </nav>
    </ScrollArea>
  );
}
