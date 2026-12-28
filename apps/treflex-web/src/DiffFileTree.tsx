import { FileTree as TreeModel, type FileTreeSortComparator } from "@pierre/trees";
import { T3_PIERRE_ICONS } from "@t3tools/shared/fileTreeIcons";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";

import { type IDiffTreeFile, listedOrder, treeNames } from "./diffTree";
import type { IJump } from "./fileJump";
import themeCss from "./fileTreeTheme.css?inline";
import { ChevronsDownUp, ChevronsUpDown } from "./icons";
import { rowOf, styleTree, titleClippedRow } from "./pierreTree";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";
import { COARSE_POINTER_QUERY } from "./viewport";

// Follows apps/web/src/components/diffs/DiffFileTree.tsx.

const TOUCH_ROW_HEIGHT = 36;

export default function DiffFileTree(props: {
  label: string;
  files: IDiffTreeFile[];
  scheme: "light" | "dark";
  /** The file a view opened the diff at, by path. */
  selected: IJump | null;
  onSelect: (path: string) => void;
  footer?: JSX.Element;
}) {
  let names = treeNames([]);
  let order: FileTreeSortComparator = () => 0;
  /** Set while this code, not the person, changes the tree. */
  let syncing = false;
  let shown: IJump | null = null;
  const [folders, setFolders] = createSignal(0);
  const [allOpen, setAllOpen] = createSignal(true);

  const select = (name: string | undefined) => {
    if (name !== undefined && names.Names.includes(name)) props.onSelect(names.pathOf(name));
  };
  const model = new TreeModel({
    density: "compact",
    ...(window.matchMedia(COARSE_POINTER_QUERY).matches ? { itemHeight: TOUCH_ROW_HEIGHT } : {}),
    flattenEmptyDirectories: true,
    initialExpansion: "open",
    icons: T3_PIERRE_ICONS,
    paths: [],
    search: false,
    sort: (left, right) => order(left, right),
    unsafeCSS: themeCss,
    onSelectionChange: (selected) => {
      if (!syncing) select(selected.at(-1));
    },
  });
  const folderAt = (path: string) => {
    const item = model.getItem(path);
    return item !== null && "expand" in item ? item : null;
  };
  const closedFolders = () =>
    names.Folders.filter((path) => folderAt(path)?.isExpanded() === false);
  const noteFolders = () => {
    if (!syncing) setAllOpen(closedFolders().length === 0);
  };
  /** Changes the tree without its events counting as the person's. */
  const sync = (change: () => void) => {
    syncing = true;
    try {
      change();
    } finally {
      syncing = false;
    }
    noteFolders();
  };
  const unsubscribe = model.subscribe(noteFolders);

  createEffect(
    () => props.files,
    (files) =>
      sync(() => {
        const paths = files.map((file) => file.Path);
        const next = treeNames(paths);
        if (next.Names.join("\0") !== names.Names.join("\0")) {
          const closed = closedFolders();
          names = next;
          order = listedOrder(next.Names);
          model.resetPaths(next.Names);
          for (const path of closed) folderAt(path)?.collapse();
          setFolders(next.Folders.length);
        }
        model.setGitStatus(
          files.map((file, index) => ({ path: next.Names[index]!, status: file.Status })),
        );
      }),
  );
  createEffect(
    () => [props.selected, props.files] as const,
    ([selected]) => {
      if (selected === null || (shown?.Key === selected.Key && shown.Id === selected.Id)) return;
      const name = names.Names.find((held) => names.pathOf(held) === selected.Key);
      const item = name === undefined ? null : model.getItem(name);
      if (name === undefined || item === null) return;
      shown = selected;
      sync(() => {
        for (const held of model.getSelectedPaths())
          if (held !== name) model.getItem(held)?.deselect();
        for (let slash = name.indexOf("/"); slash !== -1; slash = name.indexOf("/", slash + 1))
          folderAt(name.slice(0, slash + 1))?.expand();
        item.select();
        model.scrollToPath(name, { focus: false, offset: "nearest" });
      });
    },
  );

  const setAll = (open: boolean) =>
    sync(() => {
      for (const path of names.Folders) {
        const folder = folderAt(path);
        if (folder === null || folder.isExpanded() === open) continue;
        if (open) folder.expand();
        else folder.collapse();
      }
    });
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    // Pierre reports no change for a click on its only selected row.
    const selected = model.getSelectedPaths();
    const path = rowOf(event)?.getAttribute("data-item-path");
    if (path != null && selected.length === 1 && selected[0] === path) select(path);
  };
  const mount = cleanupRef((wrapper: HTMLDivElement) => {
    model.render({ containerWrapper: wrapper });
    const element = model.getFileTreeContainer();
    if (element !== undefined) {
      styleTree(element);
      element.setAttribute(
        "aria-label",
        untrack(() => props.label),
      );
    }
    // Before Pierre's own handlers, which are on the rows.
    wrapper.addEventListener("click", onClick, true);
    wrapper.addEventListener("pointerover", titleClippedRow);
    return undefined;
  });
  createEffect(
    () => props.scheme,
    (scheme) => {
      const element = model.getFileTreeContainer();
      if (element !== undefined) element.style.colorScheme = scheme;
    },
  );
  onCleanup(() => {
    unsubscribe();
    model.cleanUp();
  });

  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div
        class="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-2 text-xs text-muted-foreground"
        data-surface-subheader
      >
        <span class="px-1 font-medium text-foreground">Files</span>
        <span class="ml-auto tabular-nums">{props.files.length}</span>
        <Show when={folders() > 0}>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={allOpen() ? "Collapse all folders" : "Expand all folders"}
            data-tip={allOpen() ? "Collapse all folders" : "Expand all folders"}
            onClick={() => setAll(!allOpen())}
          >
            <Show when={allOpen()} fallback={<ChevronsUpDown class="size-3.5" />}>
              <ChevronsDownUp class="size-3.5" />
            </Show>
          </Button>
        </Show>
      </div>
      <div ref={mount} class="flex min-h-0 flex-1 flex-col" />
      {props.footer}
    </div>
  );
}
