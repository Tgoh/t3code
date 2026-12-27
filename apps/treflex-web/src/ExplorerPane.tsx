import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";

import {
  EXPLORER_MIN_WIDTH,
  explorerMaxWidth,
  explorerWidthFromKey,
  fitExplorerWidth,
} from "./explorerWidth";
import { isPressMove } from "./pressPointer";

interface IRailDrag {
  Press: PointerEvent;
  StartWidth: number;
  Width: number;
  Moved: boolean;
}

function ExplorerRail(props: {
  label: string;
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
      aria-label={props.label}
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

/** A folder tree: a resizable column beside a file or diff, or the whole width of its row. */
export function ExplorerPane(props: {
  beside: boolean;
  resizeLabel: string;
  rowWidth: number;
  /** The stored width, or null for the default. */
  width: number | null;
  /** Settles once the new width is stored, which the dragged one shows until. */
  onWidth: (width: number) => Promise<unknown>;
  children: JSX.Element;
}) {
  const [dragWidth, setDragWidth] = createSignal<number | null>(null);
  const width = () => fitExplorerWidth(dragWidth() ?? props.width, props.rowWidth);
  const resized = (next: number | null) => {
    if (next === null) return setDragWidth(null);
    void props.onWidth(next).finally(() => setDragWidth(null));
  };
  return (
    <aside
      aria-label="File explorer"
      class={[
        "relative flex min-h-0 min-w-0 bg-background",
        props.beside ? "shrink-0 border-l border-border/60" : "col-span-full",
      ]}
      style={{ width: props.beside ? `${width()}px` : undefined }}
    >
      <Show when={props.beside}>
        <ExplorerRail
          label={props.resizeLabel}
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
