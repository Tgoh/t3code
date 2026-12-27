import type { JSX } from "@solidjs/web";
import { createSignal, lazy, Loading, Match, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import {
  EXPLORER_MIN_WIDTH,
  explorerMaxWidth,
  explorerWidthFromKey,
  fitExplorerWidth,
} from "./explorerWidth";
import { FileHeader } from "./FileHeader";
import { type IFilePanel, isFolder } from "./FilePanel";
import { trailChildOf } from "./filePath";
import FileTree from "./FileTree";
import { setPreferences } from "./Preferences";
import { isPressMove } from "./pressPointer";
import { type ISurface, shownTree } from "./RightPanel";
import ThreadSession, { projectName as projectNameSelector } from "./ThreadSession";
import { cleanupRef } from "./ui/cleanupRef";
import { Spinner } from "./ui/Spinner";

const FileBrowserPanel = lazy(() => import("./FileBrowserPanel"));
const WorkspaceFile = lazy(() => import("./FilePreviewPanel"));

interface IRailDrag {
  Press: PointerEvent;
  StartWidth: number;
  Width: number;
  Moved: boolean;
}

function ExplorerRail(props: {
  width: number;
  rowWidth: number;
  onResize: (width: number) => void;
  /** The drag or key ended, with the width to keep, or null when nothing moved. */
  onDone: (width: number | null) => void;
}) {
  const [drag, setDrag] = createSignal<IRailDrag | null>(null);
  const finish = (event: PointerEvent) => {
    const held = drag();
    if (held === null || held.Press.pointerId !== event.pointerId) return;
    setDrag(null);
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
    props.onDone(held.Moved ? held.Width : null);
  };
  return (
    <div
      role="separator"
      tabindex={0}
      aria-label="Resize file explorer"
      aria-orientation="vertical"
      aria-valuenow={props.width}
      aria-valuemin={EXPLORER_MIN_WIDTH}
      aria-valuemax={explorerMaxWidth(props.rowWidth)}
      class="group absolute inset-y-0 left-0 z-40 w-1 cursor-col-resize touch-none select-none outline-none any-pointer-coarse:w-2"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag() !== null) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        setDrag({ Press: event, StartWidth: props.width, Width: props.width, Moved: false });
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(event) => {
        const held = drag();
        if (held === null || !isPressMove(held.Press, event)) return;
        event.preventDefault();
        const delta = held.Press.clientX - event.clientX;
        const width = fitExplorerWidth(held.StartWidth + delta, props.rowWidth);
        setDrag({ ...held, Width: width, Moved: held.Moved || Math.abs(delta) > 2 });
        props.onResize(width);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const width = explorerWidthFromKey(event.key, props.width, props.rowWidth);
        if (width === null) return;
        event.preventDefault();
        event.stopPropagation();
        props.onDone(width);
      }}
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-transparent transition-colors duration-150 group-hover:bg-border group-focus-visible:w-0.5 group-focus-visible:bg-ring group-active:bg-primary/60"
      />
    </div>
  );
}

/** The folder browser: a column beside a file, or the whole width of a folder's tab. */
function ExplorerPane(props: { beside: boolean; rowWidth: number; children: JSX.Element }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [dragWidth, setDragWidth] = createSignal<number | null>(null);
  const width = () =>
    fitExplorerWidth(
      dragWidth() ?? environmentState().Local.Preferences.ExplorerWidth,
      props.rowWidth,
    );
  const resized = (next: number | null) => {
    if (next === null) return setDragWidth(null);
    void dispatch(setPreferences, environment, { ExplorerWidth: next }).finally(() =>
      setDragWidth(null),
    );
  };
  return (
    <aside
      aria-label="File explorer"
      class={[
        "relative flex min-h-0 min-w-0 bg-background",
        props.beside ? "border-l border-border/60" : "col-span-full",
      ]}
      style={{ width: props.beside ? `${width()}px` : undefined }}
    >
      <Show when={props.beside}>
        <ExplorerRail
          width={width()}
          rowWidth={props.rowWidth}
          onResize={setDragWidth}
          onDone={resized}
        />
      </Show>
      {props.children}
    </aside>
  );
}

const Waiting = (props: { class: string }) => (
  <div
    role="status"
    aria-label="Loading"
    class={`flex min-h-0 flex-1 items-center justify-center text-muted-foreground ${props.class}`}
  >
    <Spinner size="lg" />
  </div>
);

// Follows the header, preview and explorer in apps/web/src/components/files/FilePreviewPanel.tsx.
/** A workspace file or folder. The folder browser stays mounted as the tabs beside it change. */
export function FilesSurface(props: { surface: ISurface | null }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionProjectName = useSelect(projectNameSelector, session);
  const [rowWidth, setRowWidth] = createSignal(0);
  const right = () => sessionState().Panels.Right;
  const root = () => (props.surface?.Kind === "files" ? props.surface : null);
  const panel = (): IFilePanel | null =>
    props.surface?.Kind === "file" && props.surface.Panel.Source.Kind === "workspace"
      ? props.surface.Panel
      : null;
  const folder = () => {
    const held = panel();
    return held !== null && isFolder(held) ? held : null;
  };
  const file = () => (folder() === null ? panel() : null);
  const shown = () => shownTree(right());
  const selected = () => {
    const tree = shown();
    if (tree === null) return null;
    const path = tree.Host ? trailChildOf(tree.Root, folder()?.Trail ?? tree.Root) : tree.Path;
    return path === null ? null : { Path: path, RevealId: tree.RevealId };
  };
  const measure = cleanupRef((row: HTMLDivElement) => {
    const observer = new ResizeObserver(() => setRowWidth(row.clientWidth));
    observer.observe(row);
    return () => observer.disconnect();
  });
  return (
    <div
      ref={measure}
      class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background"
    >
      <Switch>
        <Match when={root()}>
          {(held) => (
            <FileHeader
              cwd={held().Cwd}
              path=""
              trail={held().Trail}
              folder={true}
              settled={true}
            />
          )}
        </Match>
        <Match when={folder()} keyed>
          {(held) => (
            <Show when={held.Source.Kind === "workspace" ? held.Source : null}>
              {(source) => (
                <FileHeader
                  cwd={source().Cwd}
                  path={source().Path}
                  trail={held.Trail}
                  folder={true}
                  settled={true}
                />
              )}
            </Show>
          )}
        </Match>
        <Match when={file()} keyed>
          {(held) => (
            <Loading fallback={<Waiting class="row-span-2" />}>
              <WorkspaceFile panel={held} />
            </Loading>
          )}
        </Match>
      </Switch>
      <Show when={shown() === null ? null : right().Tree} keyed>
        {(tree) => (
          <FileTree value={tree}>
            <ExplorerPane beside={file() !== null} rowWidth={rowWidth()}>
              <Loading fallback={<Waiting class="" />}>
                <FileBrowserPanel
                  projectName={tree.Host ? tree.Root : (sessionProjectName() ?? "Project folder")}
                  selected={selected()}
                />
              </Loading>
            </ExplorerPane>
          </FileTree>
        )}
      </Show>
    </div>
  );
}
