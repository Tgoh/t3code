import { FileTree as TreeModel } from "@pierre/trees";
import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { T3_PIERRE_ICONS } from "@t3tools/shared/fileTreeIcons";
import { resolveEventKeys } from "@t3tools/shared/keybindingMatching";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { joinHostPath } from "./filePath";
import { FileRowMenu, type IFileRow, useAddToChat } from "./FileRowMenu";
import { openTreeFile, refreshFiles } from "./Files";
import FileTree, {
  ancestorFolders,
  loadingFolders,
  parentFolder,
  revalidateFolders,
  searchTree,
  setAllExpanded,
  setFoldersExpanded,
  treeEntries,
  treeStatus,
} from "./FileTree";
import { rebuildsTree, treePathUpdates } from "./fileTreePaths";
import themeCss from "./fileTreeTheme.css?inline";
import { ChevronsDownUp, ChevronsUpDown } from "./icons";
import type { IFileEntry } from "./Infrastructure/commandEffects";
import { colorScheme } from "./Preferences";
import { DROP_OVER, DROP_TARGET } from "./threadDrag";
import ThreadSession from "./ThreadSession";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { InputGroup, InputGroupInput } from "./ui/InputGroup";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { COARSE_POINTER_QUERY, longPress } from "./viewport";

// Follows apps/web/src/components/files/FileBrowserPanel.tsx, pierre-tree-theme.ts and
// fileTreeDragMention.ts. Loaded with the first tree, so Pierre stays out of the main bundle.
// A folder's path ends in a slash in Pierre's tree and has none in main state.

const TOUCH_ROW_HEIGHT = 36;

const treePathOf = (entry: IFileEntry) =>
  entry.kind === "directory" ? `${entry.path}/` : entry.path;
const plainPath = (path: string) => path.replace(/\/+$/, "");

/** The row an event landed on, which is inside the tree's shadow root. */
const rowOf = (event: Event): HTMLElement | null =>
  event
    .composedPath()
    .find(
      (node): node is HTMLElement =>
        node instanceof HTMLElement && node.hasAttribute("data-item-path"),
    ) ?? null;

const isTyping = () =>
  document.activeElement?.matches(
    "input, textarea, [contenteditable]:not([contenteditable=false])",
  ) === true;

export interface ISelectedRow {
  Path: string;
  /** Changes when the same path should show again. */
  RevealId: number;
}

interface IRowMenu {
  Row: IFileRow;
  At: { X: number; Y: number };
}

/** Clipped names can't be scrolled to, so a clipped row gets its full name as its title. */
function titleClippedRow(event: Event) {
  const row = rowOf(event);
  if (row === null) return;
  const label = row.getAttribute("aria-label");
  const clipped = [...row.querySelectorAll<HTMLElement>("[data-truncate-content='visible']")].some(
    (element) => element.scrollWidth > element.clientWidth,
  );
  if (label !== null && clipped) row.title = label;
  else row.removeAttribute("title");
}

export default function FileBrowserPanel(props: {
  projectName: string;
  selected: ISelectedRow | null;
}) {
  const environment = useProvider(Environment);
  const scheme = useSelect(colorScheme, environment);
  const session = useProvider(ThreadSession);
  const tree = useProvider(FileTree);
  const treeState = useEntity(tree);
  const entries = useSelect(treeEntries, tree);
  const status = useSelect(treeStatus, tree);
  const loading = useSelect(loadingFolders, tree);
  const dispatch = useDispatch();
  const addToChat = useAddToChat();
  const [menu, setMenu] = createSignal<IRowMenu | null>(null);
  const [matches, setMatches] = createSignal(0);
  let searchInput: HTMLInputElement | undefined;

  const { Root: root, Host: host } = untrack(treeState);
  const searching = () => treeState().Query.trim() !== "";
  const noMatches = () => searching() && matches() === 0;

  /** The paths and open folders Pierre's tree holds. */
  let applied: string[] | null = null;
  let open = new Set<string>();
  let kinds = new Map<string, IFileEntry["kind"]>();
  let spinning = new Set<string>();
  /** Set while this code, not the person, changes the tree. */
  let syncing = false;
  /** The file last picked in the tree, whose row needs no reveal. */
  let clicked: string | null = null;
  let handled: string | null = null;
  /** The revealed row, kept in view as folders load above it until the person scrolls. */
  let followed: string | null = null;
  let dragged: readonly string[] = [];
  let touched = false;
  let onScreen: Set<string> | null = null;

  const openFile = (path: string, keep = false) => {
    clicked = path;
    const target = host ? joinHostPath(root, path) : projectPanelPath(path);
    void dispatch(openTreeFile, session, target, keep);
  };
  /** Pierre asks for a row's decoration as it draws it, the only sign of which rows are on screen. */
  const drawn = (folder: string) => {
    if (onScreen === null) {
      onScreen = new Set();
      queueMicrotask(() => {
        const folders = onScreen ?? new Set<string>();
        onScreen = null;
        const held = untrack(treeState).Folders;
        const stale = [...folders].filter((path) =>
          [...ancestorFolders(path), path].some((at) => held[at]?.Stale),
        );
        if (stale.length > 0) void dispatch(revalidateFolders, tree, stale);
      });
    }
    onScreen.add(folder);
  };

  const coarse = window.matchMedia(COARSE_POINTER_QUERY).matches;
  const model = new TreeModel({
    density: "compact",
    ...(coarse ? { itemHeight: TOUCH_ROW_HEIGHT } : {}),
    // A long press on a draggable row starts iOS's own drag in place of the row's menu.
    dragAndDrop: coarse ? false : { canDrag: () => !touched, canDrop: () => false },
    fileTreeSearchMode: "hide-non-matches",
    flattenEmptyDirectories: true,
    initialExpansion: "closed",
    icons: T3_PIERRE_ICONS,
    paths: [],
    search: false,
    unsafeCSS: themeCss,
    onSearchChange: (value) => {
      if (value === null && !syncing) void dispatch(searchTree, tree, "");
    },
    onSelectionChange: (selected) => {
      const path = selected.at(-1);
      if (syncing || dragged.length > 0 || path === undefined) return;
      if (kinds.get(path) === "file") openFile(path);
    },
    renderRowDecoration: ({ item, row }) => {
      const path = plainPath(item.path);
      const expanded = row.kind === "directory" && row.isExpanded;
      drawn(expanded ? path : parentFolder(path));
      return expanded && spinning.has(path)
        ? { icon: "t3-tree-icon-loading", title: "Loading…" }
        : null;
    },
  });

  const folderAt = (path: string) => {
    const item = model.getItem(`${path}/`);
    return item !== null && "expand" in item ? item : null;
  };
  const redraw = () => model.setComposition(model.getComposition());

  // Outside a search, whatever opened or closed since the last sync was the person's doing.
  const unsubscribe = model.subscribe(() => {
    setMatches(model.isSearchOpen() ? model.getSearchMatchingPaths().length : 0);
    if (syncing || model.isSearchOpen()) return;
    const expanded: string[] = [];
    const collapsed: string[] = [];
    for (const [path, kind] of kinds) {
      if (kind !== "directory" || folderAt(path)?.isExpanded() === open.has(path)) continue;
      if (open.delete(path)) collapsed.push(path);
      else {
        open.add(path);
        expanded.push(path);
      }
    }
    if (expanded.length + collapsed.length > 0)
      void dispatch(setFoldersExpanded, tree, expanded, collapsed);
  });

  const syncPaths = (next: IFileEntry[], expanded: Record<string, true>): boolean => {
    const paths = next.map(treePathOf);
    const previous = applied;
    const openPaths = () => Object.keys(expanded).map((path) => `${path}/`);
    kinds = new Map(next.map((entry) => [entry.path, entry.kind]));
    applied = paths;
    if (previous === null) {
      model.resetPaths(paths, { initialExpandedPaths: openPaths() });
      return true;
    }
    const updates = treePathUpdates(previous, paths);
    if (updates.length === 0) return false;
    if (rebuildsTree(previous, paths, updates)) {
      // A reset keeps the old search's matches, so the search closes first and runs again after.
      if (model.isSearchOpen()) model.closeSearch();
      model.resetPaths(paths, { initialExpandedPaths: openPaths() });
    } else model.batch(updates);
    return true;
  };
  const syncSearch = (query: string) => {
    if (query.trim() === "") {
      if (model.isSearchOpen()) model.closeSearch();
    } else if (!model.isSearchOpen() || model.getSearchValue() !== query.trim().toLowerCase())
      model.setSearch(query);
  };
  const syncFolders = (expanded: Record<string, true>): boolean => {
    let changed = false;
    open = new Set();
    for (const [path, kind] of kinds) {
      if (kind !== "directory") continue;
      const wanted = expanded[path] === true;
      if (wanted) open.add(path);
      const item = folderAt(path);
      if (item === null || item.isExpanded() === wanted) continue;
      if (wanted) item.expand();
      else item.collapse();
      changed = true;
    }
    return changed;
  };
  const reveal = (selected: ISelectedRow | null) => {
    if (selected === null) {
      handled = null;
      followed = null;
      return;
    }
    const kind = kinds.get(selected.Path);
    const path = kind === "directory" ? `${selected.Path}/` : selected.Path;
    const item = kind === undefined ? null : model.getItem(path);
    if (item === null) {
      handled = null;
      return;
    }
    const key = JSON.stringify([selected.Path, selected.RevealId]);
    if (handled === key) return;
    handled = key;
    const picked = clicked === selected.Path && item.isSelected();
    clicked = null;
    if (picked) {
      followed = null;
      return;
    }
    for (const held of model.getSelectedPaths()) if (held !== path) model.getItem(held)?.deselect();
    item.select();
    followed = path;
    model.scrollToPath(path, { focus: !isTyping(), offset: "center" });
  };

  createEffect(
    () => ({
      Ready: status().Ready,
      Entries: entries(),
      Expanded: { ...treeState().Expanded },
      Query: treeState().Query,
      Selected: props.selected === null ? null : { ...props.selected },
    }),
    ({ Ready, Entries, Expanded, Query, Selected }) => {
      if (!Ready) return;
      syncing = true;
      try {
        let moved = syncPaths(Entries, Expanded);
        if (moved)
          model.setGitStatus(
            Entries.filter((entry) => entry.ignored).map((entry) => ({
              path: treePathOf(entry),
              status: "ignored",
            })),
          );
        syncSearch(Query);
        if (!model.isSearchOpen() && syncFolders(Expanded)) moved = true;
        if (moved && followed !== null)
          model.scrollToPath(followed, { focus: false, offset: "center" });
        reveal(Selected);
      } finally {
        syncing = false;
      }
      setMatches(model.isSearchOpen() ? model.getSearchMatchingPaths().length : 0);
    },
  );
  createEffect(
    () => [loading(), treeState().Refreshes] as const,
    ([folders]) => {
      spinning = new Set(folders);
      redraw();
    },
  );

  const showMenu = (row: HTMLElement, x: number, y: number) => {
    const path = plainPath(row.getAttribute("data-item-path") ?? "");
    const kind = kinds.get(path);
    if (kind === undefined) return;
    setMenu({ Row: { Path: path, Folder: kind === "directory" }, At: { X: x, Y: y } });
  };
  let pressedRow: HTMLElement | null = null;
  const press = longPress((x, y) => {
    if (pressedRow !== null) showMenu(pressedRow, x, y);
  });

  /** Lets the rows being dragged drop on a message box, as their mentions. */
  const startDrag = (event: DragEvent) => {
    const row = rowOf(event);
    if (row === null || event.dataTransfer === null) return;
    const from = row.getAttribute("data-item-path")!;
    const selected = model.getSelectedPaths();
    dragged = selected.includes(from) ? [...selected] : [from];
    const mentions = dragged
      .map(plainPath)
      .map((path) => serializeComposerFileLink(host ? joinHostPath(root, path) : path))
      .join(" ");
    let over: Element | null = null;
    const setOver = (target: Element | null) => {
      if (target === over) return;
      over?.removeAttribute(DROP_OVER);
      target?.setAttribute(DROP_OVER, "");
      over = target;
    };
    const claim = (moved: DragEvent) => {
      const target =
        moved.target instanceof Element ? moved.target.closest(`[${DROP_TARGET}]`) : null;
      setOver(target);
      if (target === null) return false;
      moved.preventDefault();
      moved.stopPropagation();
      // Pierre's drags allow only a move, so any other effect would cancel the drop.
      if (moved.dataTransfer !== null) moved.dataTransfer.dropEffect = "move";
      return true;
    };
    const drop = (dropped: DragEvent) => {
      if (claim(dropped)) addToChat(mentions);
      setOver(null);
    };
    stopDrag = () => {
      stopDrag = null;
      setOver(null);
      document.removeEventListener("dragenter", claim, true);
      document.removeEventListener("dragover", claim, true);
      document.removeEventListener("drop", drop, true);
      for (const path of dragged) model.getItem(path)?.deselect();
      dragged = [];
    };
    document.addEventListener("dragenter", claim, true);
    document.addEventListener("dragover", claim, true);
    document.addEventListener("drop", drop, true);
  };
  let stopDrag: (() => void) | null = null;

  const onClick = (event: MouseEvent) => {
    if (press.swallowsClick()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    // Pierre reports no change for a click on its only selected row.
    const selected = model.getSelectedPaths();
    const path = rowOf(event)?.getAttribute("data-item-path");
    if (path == null || selected.length !== 1 || selected[0] !== path) return;
    if (kinds.get(path) === "file") openFile(path, event.detail >= 2);
  };

  const mount = cleanupRef((wrapper: HTMLDivElement) => {
    model.render({ containerWrapper: wrapper });
    const element = model.getFileTreeContainer();
    if (element !== undefined) {
      element.classList.add("min-h-0", "flex-1", "overflow-hidden");
      for (const [name, value] of [
        ["--trees-fg-override", "var(--contrast-foreground)"],
        ["--trees-fg-muted-override", "var(--contrast-muted-foreground)"],
        ["--trees-status-ignored-override", "var(--contrast-muted-foreground)"],
      ] as const)
        element.style.setProperty(name, value);
    }
    const onPointerDown = (event: PointerEvent) => {
      touched = event.pointerType === "touch";
      pressedRow = rowOf(event);
      press.onPointerDown(event);
    };
    const onContextMenu = (event: MouseEvent) => {
      const row = rowOf(event);
      if (row === null) return;
      event.preventDefault();
      event.stopPropagation();
      // Android raises this at the end of the same long press.
      if (!touched || menu() === null) showMenu(row, event.clientX, event.clientY);
    };
    const onDragEnd = () => stopDrag?.();
    // Before Pierre's own handlers, which are on the rows.
    wrapper.addEventListener("click", onClick, true);
    wrapper.addEventListener("contextmenu", onContextMenu, true);
    wrapper.addEventListener("dragstart", startDrag, true);
    wrapper.addEventListener("dragend", onDragEnd);
    wrapper.addEventListener("pointerdown", onPointerDown, true);
    wrapper.addEventListener("pointermove", press.onPointerMove);
    wrapper.addEventListener("pointerup", press.onPointerUp);
    wrapper.addEventListener("pointercancel", press.onPointerCancel);
    wrapper.addEventListener("pointerover", titleClippedRow);
    return undefined;
  });
  createEffect(
    () => [scheme(), props.projectName] as const,
    ([shown, name]) => {
      const element = model.getFileTreeContainer();
      if (element === undefined) return;
      element.style.colorScheme = shown;
      element.setAttribute("aria-label", `${name} files`);
    },
  );
  onCleanup(() => {
    press.onPointerCancel();
    stopDrag?.();
    unsubscribe();
    model.cleanUp();
  });

  const search = (query: string) => void dispatch(searchTree, tree, query);
  const refresh = () => void dispatch(refreshFiles, session);
  const stopFollowing = () => {
    followed = null;
  };
  return (
    <div
      class="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      onWheel={stopFollowing}
      onPointerDown={stopFollowing}
      onTouchStart={stopFollowing}
      onKeyDown={(event) => {
        stopFollowing();
        const mod = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
        if (!mod || event.altKey || event.shiftKey || !resolveEventKeys(event).has("f")) return;
        event.preventDefault();
        searchInput?.focus();
        searchInput?.select();
      }}
    >
      <div
        class="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-2"
        data-surface-subheader
      >
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Refresh workspace files"
          data-tip={status().Pending ? "Refreshing…" : "Refresh files"}
          onClick={refresh}
        >
          <RefreshIcon refreshing={status().Pending} />
        </Button>
        <InputGroup variant="ghost" class="h-7 min-w-0 flex-1">
          <InputGroupInput
            ref={(element: HTMLInputElement) => {
              searchInput = element;
            }}
            dir="ltr"
            type="text"
            role="searchbox"
            name="project-files-search"
            size="sm"
            value={treeState().Query}
            aria-label={`Search ${props.projectName} files`}
            placeholder="Search files"
            spellcheck={false}
            onInput={(event) => search(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
              if (event.currentTarget.value !== "" || event.repeat) {
                event.preventDefault();
                event.stopPropagation();
                search("");
              } else event.currentTarget.blur();
            }}
          />
        </InputGroup>
        <Show when={status().HasFolders && !host}>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={status().AllExpanded ? "Collapse all folders" : "Expand all folders"}
            data-tip={status().AllExpanded ? "Collapse all folders" : "Expand all folders"}
            onClick={() => void dispatch(setAllExpanded, tree, !status().AllExpanded)}
          >
            <Show when={status().AllExpanded} fallback={<ChevronsUpDown class="size-3.5" />}>
              <ChevronsDownUp class="size-3.5" />
            </Show>
          </Button>
        </Show>
      </div>
      <Show when={status().Error}>
        {(error) => (
          <button
            type="button"
            onClick={refresh}
            class="p-4 text-left text-xs leading-relaxed text-destructive"
          >
            {error()} Click to retry.
          </button>
        )}
      </Show>
      <Show when={searching() && treeState().HitsTruncated && !treeState().Searching}>
        <div class="px-3 py-1 text-xs text-muted-foreground">
          More matches available. Refine your search.
        </div>
      </Show>
      <Show when={(!status().Ready && status().Error === null) || treeState().Searching}>
        <div
          role="status"
          class={
            entries().length > 0 && !noMatches()
              ? "sr-only"
              : "px-3 py-1 text-xs text-muted-foreground"
          }
        >
          Loading files…
        </div>
      </Show>
      <Show
        when={noMatches() && status().Ready && !treeState().Searching && status().Error === null}
      >
        <div role="status" class="px-3 py-4 text-xs text-muted-foreground">
          No matching files.
        </div>
      </Show>
      {/* With no matches Pierre shows the whole tree again, so it hides. */}
      <div ref={mount} class={noMatches() ? "hidden" : "flex min-h-0 flex-1 flex-col"} />
      <Presence when={menu()} keyed>
        {(held) => (
          <FileRowMenu
            row={held().Row}
            at={held().At}
            root={root}
            host={host}
            onOpen={() => openFile(held().Row.Path, true)}
            onClose={() => setMenu(null)}
          />
        )}
      </Presence>
    </div>
  );
}
