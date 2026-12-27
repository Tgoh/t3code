import { createSignal } from "solid-js";

import { isPressMove } from "./pressPointer";
import { DEFAULT_PANEL_WIDTH, fitPanelWidth } from "./rightPanelWidth";

interface IRailDrag {
  Press: PointerEvent;
  StartWidth: number;
  Width: number;
  Moved: boolean;
}

/** The column's left edge, which drags its width. Sits in the panel, whose parent is the row. */
export function RightPanelRail(props: {
  onResize: (width: number) => void;
  /** The drag ended, with the width to keep, or null when it never moved. */
  onDone: (width: number | null) => void;
}) {
  const [drag, setDrag] = createSignal<IRailDrag | null>(null);
  const finish = (event: PointerEvent & { currentTarget: HTMLElement }) => {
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
      aria-label="Resize panel"
      aria-orientation="vertical"
      class="group absolute inset-y-0 left-0 z-40 w-1 cursor-col-resize touch-none select-none any-pointer-coarse:w-2"
      onPointerDown={(event) => {
        const panel = event.currentTarget.parentElement;
        if (event.button !== 0 || drag() !== null || panel === null) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        const width = panel.offsetWidth || DEFAULT_PANEL_WIDTH;
        setDrag({ Press: event, StartWidth: width, Width: width, Moved: false });
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(event) => {
        const held = drag();
        if (held === null || !isPressMove(held.Press, event)) return;
        event.preventDefault();
        const delta = held.Press.clientX - event.clientX;
        const row = event.currentTarget.parentElement?.parentElement;
        const width = fitPanelWidth(
          held.StartWidth + delta,
          window.innerWidth,
          row?.clientWidth ?? window.innerWidth,
        );
        setDrag({ ...held, Width: width, Moved: held.Moved || Math.abs(delta) > 2 });
        props.onResize(width);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-transparent transition-colors duration-150 group-hover:bg-border group-active:bg-primary/60"
      />
    </div>
  );
}
