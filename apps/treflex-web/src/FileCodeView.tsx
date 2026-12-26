import { CodeView, type CodeViewFileItem, type CodeViewOptions } from "@pierre/diffs";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { createEffect, createSignal, onCleanup, untrack } from "solid-js";

import { THEME_NAMES } from "./codeHighlighter";
import { DIFF_SURFACE_THEME_UNSAFE_CSS, fnv1a32 } from "./diffRendering";
import { acquireDiffWorkers, followScheme } from "./diffWorkers";
import { clampFileLine, createPositionMemory, isSelectAllKey } from "./filePreview";
import { type IReadingPosition, noteLongLines, readingPosition } from "./previewDom";

// Follows apps/web/src/components/files/ReadOnlySourcePreview.tsx, updateFileLinkReveal in
// FilePreviewPanel.tsx, and FILE_LINK_REVEAL_UNSAFE_CSS in fileSurfaceChrome.tsx. The kept
// position is treflex's own (see README), not useFileLineReveal's scrollTop.

type IScheme = keyof typeof THEME_NAMES;

const REVEAL_ATTRIBUTE = "data-file-link-reveal";

const FILE_VIEW_UNSAFE_CSS = `
  ${DIFF_SURFACE_THEME_UNSAFE_CSS}

  diffs-container {
    --diffs-bg: var(--code-background, var(--background)) !important;
    --diffs-light-bg: var(--code-background, var(--background)) !important;
    --diffs-dark-bg: var(--code-background, var(--background)) !important;
    background-color: var(--code-background, var(--background)) !important;
    color: var(--code-foreground, var(--foreground)) !important;
  }

  [${REVEAL_ATTRIBUTE}][data-line] {
    --diffs-line-bg: light-dark(
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 82%,
        var(--diffs-bg-selection-override, var(--diffs-selection-base))
      ),
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 75%,
        var(--diffs-bg-selection-override, var(--diffs-selection-base))
      )
    ) !important;
  }

  [${REVEAL_ATTRIBUTE}][data-column-number] {
    background-color: light-dark(
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 75%,
        var(--diffs-bg-selection-number-override, var(--diffs-selection-base))
      ),
      color-mix(
        in lab,
        var(--diffs-computed-diff-line-bg) 60%,
        var(--diffs-bg-selection-number-override, var(--diffs-selection-base))
      )
    ) !important;
    color: var(--diffs-selection-number-fg) !important;
  }
`;

const ITEM_ID = "file";

function markRevealedLine(node: HTMLElement, line: number | null): void {
  const root = node.shadowRoot ?? node;
  for (const element of root.querySelectorAll(`[${REVEAL_ATTRIBUTE}]`)) {
    element.removeAttribute(REVEAL_ATTRIBUTE);
  }
  if (line === null) return;
  root.querySelector(`[data-line="${line}"]`)?.setAttribute(REVEAL_ATTRIBUTE, "");
  root.querySelector(`[data-column-number="${line}"]`)?.setAttribute(REVEAL_ATTRIBUTE, "");
}

const scrollPositions = createPositionMemory<IReadingPosition>();

export default function FileCodeView(props: {
  name: string;
  text: string;
  wrap: boolean;
  scheme: IScheme;
  /** Names the workspace file, so its reading position outlives the view; null forgets it. */
  positionKey: string | null;
  revealLine: number | null;
  /** Each request to reveal `revealLine`; one equal to `revealedId` has been. */
  revealId: number;
  revealedId: number | null;
  onRevealed: (id: number) => void;
}) {
  const workers = acquireDiffWorkers(untrack(() => props.scheme));
  const line = () =>
    props.revealLine === null ? null : clampFileLine(props.text, props.revealLine);
  const item = (): CodeViewFileItem<undefined> => ({
    id: ITEM_ID,
    type: "file",
    file: {
      name: props.name,
      contents: props.text,
      cacheKey: `${props.name}:${fnv1a32(props.text)}`,
    },
    version: fnv1a32(props.text),
  });
  const options = (): CodeViewOptions<undefined, undefined> => ({
    disableFileHeader: true,
    overflow: props.wrap ? "wrap" : "scroll",
    theme: THEME_NAMES[props.scheme],
    themeType: props.scheme,
    preferredHighlighter: "highlights",
    unsafeCSS: FILE_VIEW_UNSAFE_CSS,
    layout: { paddingTop: 0, paddingBottom: 0, gap: 0 },
    onPostRender: (node, _instance, phase) => {
      if (phase === "unmount") return;
      markRevealedLine(node, untrack(line));
      noteLongLines(node);
    },
  });
  const view = new CodeView<undefined, undefined>(untrack(options), workers.pool);
  const reveal = (): boolean => {
    const target = untrack(line);
    const id = untrack(() => props.revealId);
    if (target === null || id === untrack(() => props.revealedId)) return false;
    view.scrollTo({ type: "line", id: ITEM_ID, lineNumber: target, align: "center" });
    props.onRevealed(id);
    return true;
  };
  // Until the reader moves, the kept position stands: rows read before the restore settles can
  // still show line 1.
  const [moved, setMoved] = createSignal(false);
  const [host, setHost] = createSignal<HTMLDivElement>();
  createEffect(host, (element) => {
    if (element === undefined) return;
    view.setup(element);
    view.setItems([untrack(item)]);
    view.render(true);
    if (reveal()) {
      setMoved(true);
      return;
    }
    const kept = scrollPositions.get(untrack(() => props.positionKey));
    if (kept === undefined) return;
    view.scrollTo({
      type: "line",
      id: ITEM_ID,
      lineNumber: clampFileLine(
        untrack(() => props.text),
        kept.Line,
      ),
      align: "start",
      // A line's rows change with wrapping, so only the padding above line 1 carries across.
      offset: kept.Wrap === untrack(() => props.wrap) ? -kept.Into : Math.max(-kept.Into, 0),
    });
  });
  // Follows selectAllSource in ReadOnlySourcePreview.tsx. The view mounts only the rows on
  // screen, so a copy after it takes the file's text rather than the selected rows'.
  const [allSelected, setAllSelected] = createSignal(false);
  const selectAll = (event: KeyboardEvent) => {
    setMoved(true);
    if (event.shiftKey) setAllSelected(false);
    if (event.defaultPrevented || !isSelectAllKey(event, isMacPlatform(navigator.platform))) return;
    event.preventDefault();
    const element = host();
    const root = element?.querySelector("diffs-container")?.shadowRoot;
    const pre = root?.querySelector("pre");
    if (!element || !pre || pre.childNodes.length === 0) return;
    element.ownerDocument.getSelection()?.selectAllChildren(pre);
    setAllSelected(true);
  };
  const copy = (event: ClipboardEvent) => {
    if (!allSelected() || !event.clipboardData) return;
    event.clipboardData.setData("text/plain", props.text);
    event.preventDefault();
  };
  createEffect(
    () => [props.wrap, props.scheme],
    () => {
      view.setOptions(untrack(options));
      view.render(true);
    },
    { defer: true },
  );
  createEffect(
    () => props.text,
    () => {
      view.setItems([untrack(item)]);
      view.render(true);
    },
    { defer: true },
  );
  createEffect(
    () => [props.revealLine, props.revealId],
    () => {
      view.render(true);
      if (reveal()) setMoved(true);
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
    const element = host();
    const position =
      element && untrack(moved)
        ? readingPosition(
            element,
            untrack(() => props.wrap),
          )
        : null;
    if (position)
      scrollPositions.set(
        untrack(() => props.positionKey),
        position,
      );
    view.cleanUp();
    workers.release();
  });
  return (
    <div
      ref={setHost}
      class="file-preview-virtualizer min-h-0 flex-1 overflow-auto outline-none"
      onKeyDown={selectAll}
      onCopy={copy}
      onPointerDown={() => {
        setMoved(true);
        setAllSelected(false);
      }}
      onWheel={() => setMoved(true)}
      onTouchStart={() => setMoved(true)}
    />
  );
}
