import { CodeView, type CodeViewDiffItem, type CodeViewOptions } from "@pierre/diffs";
import { createEffect, createSignal, onCleanup, untrack } from "solid-js";

import { THEME_NAMES } from "./codeHighlighter";
import {
  compactCount,
  DIFF_VIEW_UNSAFE_CSS,
  fileDiffPath,
  fnv1a32,
  type IFileDiffEntry,
} from "./diffRendering";
import { acquireDiffWorkers, followScheme } from "./diffWorkers";
import { createFileJump, type IJump } from "./fileJump";
import { noteLongLines } from "./previewDom";
import { buttonVariants } from "./ui/Button";
import { ADDED_TEXT, REMOVED_TEXT } from "./ui/notes";

// Follows StyledDiffCodeView and AnnotatableCodeView in apps/web/src/components/diffs, and the
// diff options and header handling of apps/web/src/components/DiffPanel.tsx.

type IScheme = keyof typeof THEME_NAMES;

export interface IShownFile {
  Entry: IFileDiffEntry;
  Collapsed: boolean;
  /** Unfolded without lines or a read on its way: drawing its header asks for them. */
  Wanted: boolean;
  /** The listed totals, which stand in for counts of the lines held; null shows none. */
  Stat: { additions: number; deletions: number } | null;
  Problem: "failed" | "truncated" | null;
}

const CANCELS_JUMP = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
const DIFF_LINE_KINDS = { "change-deletion": "Removed", "change-addition": "Added" };

const COLLAPSE_BUTTON = buttonVariants({ variant: "ghost", size: "icon-micro", class: "-ms-0.5" });
const PROBLEM_BUTTON = buttonVariants({ variant: "ghost-muted", size: "icon-micro" });
const ICONS = {
  right: ["m9 18 6-6-6-6"],
  down: ["m6 9 6 6 6-6"],
  retry: ["M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"],
  info: ["M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0", "M12 16v-4", "M12 8h.01"],
};
const HIDE_LINE_COUNTS = `[data-additions-count], [data-deletions-count] { display: none; }`;
const SVG = "http://www.w3.org/2000/svg";

function svgIcon(name: keyof typeof ICONS, className: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    class: className,
    "aria-hidden": "true",
  })) {
    svg.setAttribute(name, value);
  }
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

// Pierre renders the prefix into a slot on the file's shadow host, so it lives in the page's DOM
// and takes the page's classes.
function collapseButton(key: string, path: string, collapsed: boolean): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = COLLAPSE_BUTTON;
  button.dataset.diffFileKey = key;
  button.dataset.tip = collapsed ? "Expand diff" : "Collapse diff";
  button.setAttribute("aria-label", `${collapsed ? "Expand" : "Collapse"} ${path}`);
  button.setAttribute("aria-expanded", String(!collapsed));
  button.append(svgIcon(collapsed ? "right" : "down", "size-4 text-muted-foreground/80"));
  return button;
}

// Follows apps/web/src/components/diffs/DiffFileStatus.tsx.
function problemButton(path: string, problem: "failed" | "truncated"): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = PROBLEM_BUTTON;
  if (problem === "failed") button.dataset.diffRetryPath = path;
  button.dataset.tip =
    problem === "failed"
      ? "Retry loading diff"
      : "This file is too large to show in full. Counts include all changes.";
  button.setAttribute(
    "aria-label",
    problem === "failed" ? "Retry loading diff" : "Partial diff preview",
  );
  button.append(svgIcon(problem === "failed" ? "retry" : "info", "size-3"));
  return button;
}

function statLabel(stat: { additions: number; deletions: number }): HTMLElement {
  const label = document.createElement("span");
  label.className =
    "inline-grid grid-cols-[4ch_4ch] gap-2 text-right font-mono text-[11px] tabular-nums";
  label.setAttribute("role", "group");
  label.setAttribute("aria-label", `${stat.additions} additions, ${stat.deletions} deletions`);
  for (const [text, className] of [
    [`+${compactCount(stat.additions)}`, ADDED_TEXT],
    [`-${compactCount(stat.deletions)}`, REMOVED_TEXT],
  ] as const) {
    const count = document.createElement("span");
    count.className = className;
    count.setAttribute("aria-hidden", "true");
    count.textContent = text;
    label.append(count);
  }
  return label;
}

/** What a click in a file header asks for: the title opens the file, the rest of it toggles. */
function headerClick(
  event: MouseEvent,
): { Open: string } | { Toggle: string } | { Retry: string } | null {
  const path = event.composedPath();
  const button = path.find((node): node is HTMLButtonElement => node instanceof HTMLButtonElement);
  if (button !== undefined) {
    const retry = button.dataset.diffRetryPath;
    if (retry !== undefined) return { Retry: retry };
    const key = button.dataset.diffFileKey;
    return key === undefined ? null : { Toggle: key };
  }
  if (path.some((node) => node instanceof HTMLAnchorElement)) return null;
  const title = path.find(
    (node): node is HTMLElement => node instanceof HTMLElement && node.hasAttribute("data-title"),
  );
  if (title?.textContent) return { Open: title.textContent };
  const header = path.find(
    (node): node is HTMLElement =>
      node instanceof HTMLElement && node.hasAttribute("data-diffs-header"),
  );
  const root = header?.getRootNode();
  const key =
    root instanceof ShadowRoot
      ? root.host.querySelector("[data-diff-file-key]")?.getAttribute("data-diff-file-key")
      : null;
  return key ? { Toggle: key } : null;
}

const toItem = (file: IShownFile): CodeViewDiffItem<undefined> => ({
  id: file.Entry.Key,
  type: "diff",
  fileDiff: file.Entry.FileDiff,
  collapsed: file.Collapsed,
  version: fnv1a32(
    JSON.stringify([
      file.Entry.Version,
      file.Collapsed,
      file.Wanted,
      file.Stat?.additions,
      file.Stat?.deletions,
      file.Problem,
    ]),
  ),
});

export default function DiffCodeView(props: {
  files: IShownFile[];
  split: boolean;
  wrap: boolean;
  scheme: IScheme;
  /** Each file's counts come from its `Stat`, since not every file's lines are here. */
  listed: boolean;
  /** A file to scroll to once it's in the list. */
  reveal: IJump | null;
  onToggle: (key: string) => void;
  onOpen: (path: string) => void;
  /** Wanted files drew their headers, in order down the page. */
  onWanted: (paths: string[]) => void;
  onRetry: (path: string) => void;
}) {
  let shown = new Map<string, IShownFile>();
  const toItems = (files: IShownFile[]) => {
    shown = new Map(files.map((file) => [file.Entry.Key, file]));
    return files.map(toItem);
  };
  let drawn: Set<string> | null = null;
  const wantLines = (path: string) => {
    if (drawn === null) {
      drawn = new Set();
      queueMicrotask(() => {
        const paths = [...(drawn ?? [])];
        drawn = null;
        props.onWanted(paths);
      });
    }
    drawn.add(path);
  };
  const workers = acquireDiffWorkers(untrack(() => props.scheme));
  const options = (): CodeViewOptions<undefined, undefined> => ({
    diffStyle: props.split ? "split" : "unified",
    lineDiffType: "none",
    overflow: props.wrap ? "wrap" : "scroll",
    theme: THEME_NAMES[props.scheme],
    themeType: props.scheme,
    preferredHighlighter: "highlights",
    stickyHeaders: true,
    unsafeCSS: props.listed ? `${DIFF_VIEW_UNSAFE_CSS}\n${HIDE_LINE_COUNTS}` : DIFF_VIEW_UNSAFE_CSS,
    itemMetrics: {
      diffHeaderHeight: 32,
      hunkSeparatorHeight: 24,
      spacing: 0,
      paddingTop: 0,
      // Pierre's 8px --diffs-gap-fallback, or each expanded file loses a scrollable row.
      paddingBottom: 8,
    },
    layout: { paddingTop: 0, paddingBottom: 0, gap: 0 },
    onPostRender: (node, _instance, phase) => {
      if (phase !== "unmount") noteLongLines(node, DIFF_LINE_KINDS);
    },
    renderHeaderPrefix: (fileDiff, { item }) => {
      const path = fileDiffPath(fileDiff);
      if (shown.get(item.id)?.Wanted) wantLines(path);
      return collapseButton(item.id, path, item.collapsed === true);
    },
    renderHeaderFilenameSuffix: (fileDiff, { item }) => {
      const problem = shown.get(item.id)?.Problem;
      return problem ? problemButton(fileDiffPath(fileDiff), problem) : undefined;
    },
    renderHeaderMetadata: (_fileDiff, { item }) => {
      const stat = shown.get(item.id)?.Stat;
      return stat ? statLabel(stat) : undefined;
    },
    onItemCollapsedChange: (_item, next) => {
      if ((next.collapsed === true) !== (_item.collapsed === true)) props.onToggle(next.id);
    },
  });
  const view = new CodeView<undefined, undefined>(untrack(options), workers.pool);
  // Captured, so a header's click is handled before Pierre's own handlers inside its shadow root.
  const onClick = (event: MouseEvent) => {
    const action = headerClick(event);
    if (action === null) return;
    event.stopPropagation();
    if ("Open" in action) props.onOpen(action.Open);
    else if ("Retry" in action) props.onRetry(action.Retry);
    else props.onToggle(action.Toggle);
  };
  const jump = createFileJump(
    (key) => view.getItem(key) !== undefined,
    (key) => view.scrollTo({ type: "item", id: key, align: "start" }),
  );
  const [host, setHost] = createSignal<HTMLDivElement>();
  createEffect(host, (element) => {
    if (element === undefined) return;
    view.setup(element);
    view.setItems(untrack(() => toItems(props.files)));
    view.render(true);
    jump.request(untrack(() => props.reveal));
    element.addEventListener("click", onClick, true);
    const cancel = () => jump.cancel();
    for (const type of CANCELS_JUMP)
      element.addEventListener(type, cancel, { capture: true, passive: true });
    return () => {
      element.removeEventListener("click", onClick, true);
      for (const type of CANCELS_JUMP) element.removeEventListener(type, cancel, true);
    };
  });
  createEffect(
    () => props.reveal,
    (held) => jump.request(held),
    { defer: true },
  );
  createEffect(
    () => [props.split, props.wrap, props.scheme, props.listed],
    () => {
      view.setOptions(untrack(options));
      view.render(true);
    },
    { defer: true },
  );
  createEffect(
    () => props.files,
    (files) => {
      view.setItems(toItems(files));
      view.render(true);
      jump.request(untrack(() => props.reveal));
    },
    { defer: true },
  );
  createEffect(
    () => props.scheme,
    (scheme) => {
      void followScheme(workers.pool, scheme).catch(() => undefined);
    },
  );
  onCleanup(() => {
    view.cleanUp();
    workers.release();
  });
  return (
    <div
      ref={setHost}
      class="diff-render-surface h-full min-h-0 overflow-auto outline-none [--code-background:var(--background)]"
    />
  );
}
