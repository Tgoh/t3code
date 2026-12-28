import { onCleanup } from "solid-js";

import { isPressMove } from "./pressPointer";
import {
  dragSidebarWidth,
  type ISidebarSize,
  SIDEBAR_COLLAPSE_RATIO,
  SIDEBAR_RESTORE_FROM,
} from "./sidebarWidth";
import { SidebarRail as RailButton, SidebarRestoreButton } from "./ui/Sidebar";

interface IEdgeDrag {
  Pointer: number;
  PointerType: string;
  /** The pointer position that stands for a width of 0. */
  Left: number;
  Size: ISidebarSize;
  WasCollapsed: boolean;
  Moved: boolean;
}

interface IEdgeProps {
  minWidth: number;
  /** What the drag has reached, collapsed or not, to show while it runs. */
  onDrag: (size: ISidebarSize) => void;
  /** The drag ended, with what to keep, or null when it never moved or was abandoned. */
  onDone: (size: ISidebarSize | null) => void;
}

type IEdgeEvent = PointerEvent & { currentTarget: HTMLElement };

function edgeDrag(
  props: IEdgeProps,
  options: { from: () => number; cursor: string; collapseBelow: () => number },
) {
  const held: { Drag: IEdgeDrag | null } = { Drag: null };
  const release = () => {
    held.Drag = null;
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
  };
  // Toggling the sidebar unmounts its edge mid-drag, which abandons the drag.
  onCleanup(() => {
    if (held.Drag === null) return;
    release();
    props.onDone(null);
  });
  // An interrupted drag keeps its width, but never collapses or restores the sidebar.
  const end = (event: IEdgeEvent, released: boolean) => {
    const drag = held.Drag;
    if (drag === null || drag.Pointer !== event.pointerId) return;
    release();
    const edge = event.currentTarget;
    if (edge.hasPointerCapture(drag.Pointer)) edge.releasePointerCapture(drag.Pointer);
    const kept = drag.Moved && (released || drag.Size.Collapsed === drag.WasCollapsed);
    props.onDone(kept ? drag.Size : null);
  };
  return {
    onPointerDown: (event: IEdgeEvent) => {
      if (event.button !== 0 || held.Drag !== null) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
      const width = options.from();
      held.Drag = {
        Pointer: event.pointerId,
        PointerType: event.pointerType,
        Left: event.clientX - width,
        Size: {
          Width: Math.max(props.minWidth, width),
          Collapsed: width < options.collapseBelow(),
        },
        WasCollapsed: width < options.collapseBelow(),
        Moved: false,
      };
      document.body.style.cursor = options.cursor;
      document.body.style.userSelect = "none";
    },
    onPointerMove: (event: IEdgeEvent) => {
      const drag = held.Drag;
      if (
        drag === null ||
        !isPressMove({ pointerId: drag.Pointer, pointerType: drag.PointerType }, event)
      ) {
        return;
      }
      event.preventDefault();
      const next = event.clientX - drag.Left;
      if (Math.abs(next - options.from()) > 2) drag.Moved = true;
      drag.Size = {
        Width: dragSidebarWidth({
          Current: drag.Size.Width,
          Next: next,
          MinWidth: props.minWidth,
          ViewportWidth: window.innerWidth,
          LayoutWidth: event.currentTarget.parentElement?.clientWidth ?? window.innerWidth,
        }),
        Collapsed: next < options.collapseBelow(),
      };
      props.onDrag(drag.Size);
    },
    onPointerUp: (event: IEdgeEvent) => end(event, true),
    onPointerCancel: (event: IEdgeEvent) => end(event, false),
    onLostPointerCapture: (event: IEdgeEvent) => end(event, false),
  };
}

/**
 * The open sidebar's edge: dragging resizes it, or collapses it near the window's edge, and a
 * double-click resets it. Sits in the layout grid, so the caller renders it only while the sidebar
 * is a column.
 */
export function SidebarRail(props: IEdgeProps & { width: number; onReset: () => void }) {
  const width: { AtPress: number } = { AtPress: 0 };
  const drag = edgeDrag(props, {
    from: () => width.AtPress,
    cursor: "col-resize",
    collapseBelow: () => props.minWidth * SIDEBAR_COLLAPSE_RATIO,
  });
  return (
    <RailButton
      class="-ml-px"
      style={{ left: "calc(var(--sidebar-width) + env(safe-area-inset-left))" }}
      {...drag}
      onPointerDown={(event) => {
        width.AtPress = props.width;
        drag.onPointerDown(event);
      }}
      onDblClick={() => props.onReset()}
    />
  );
}

/** The collapsed sidebar's edge, for a mouse: dragging it out or clicking it brings the sidebar back. */
export function SidebarRestoreHandle(props: IEdgeProps & { onShow: () => void }) {
  const press = { Mouse: false, Dragged: false };
  const drag = edgeDrag(
    {
      get minWidth() {
        return props.minWidth;
      },
      onDrag: (size) => props.onDrag(size),
      onDone: (size) => {
        press.Dragged = size !== null;
        props.onDone(size === null || size.Collapsed ? null : size);
      },
    },
    { from: () => 0, cursor: "e-resize", collapseBelow: () => SIDEBAR_RESTORE_FROM },
  );
  return (
    <SidebarRestoreButton
      {...drag}
      onPointerDown={(event) => {
        press.Mouse = event.pointerType === "mouse";
        press.Dragged = false;
        if (press.Mouse) drag.onPointerDown(event);
      }}
      onClick={() => {
        if (press.Mouse && !press.Dragged) props.onShow();
      }}
    />
  );
}
