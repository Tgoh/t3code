import { resolveEventKeys } from "@t3tools/shared/keybindingMatching";
import * as Schema from "effect/Schema";

import { copyText } from "./clipboard";
import {
  bufferedViewport,
  cachedViewport,
  type CellAddr,
  cellAtPoint,
  contains,
  coverMerges,
  type createWorkerClient,
  extendSelection,
  extendTo,
  externalUrl,
  headerHeight,
  hiddenSpan,
  lastCell,
  normalizeRange,
  paintCells,
  type Painted,
  paintHeaders,
  paintSelection,
  parseHyperlinkLocation,
  retainCachedViewport,
  safeExternalHyperlink,
  selectCell,
  type Selection,
  selectionKeyReducer,
  type SheetFrameRequest,
  type SheetLayout,
  type SheetMethods,
  shiftGrid,
  SupersededError,
} from "./officeStock";
import { isPressMove } from "./pressPointer";

// Follows SpreadsheetGrid's effect in apps/web/src/components/files/office/Spreadsheet.tsx.

const HEADERS = { width: 44, height: headerHeight };
const RESIZE_REACH = 4;
const MAX_COPIED_CELLS = 200_000;
const SHEET_GREEN = "#217346";
const isSupersededError = Schema.is(SupersededError);

export type ISheetEngine = ReturnType<typeof createWorkerClient<SheetMethods>>;

export interface IOpenSheet {
  Engine: ISheetEngine;
  Layout: SheetLayout;
  /** The cell to select and scroll to. */
  Target: CellAddr | null;
  Selection: Selection | null;
  Focus: boolean;
}

export interface IReaderCell {
  Row: number;
  Column: number;
  Text: string;
}

interface IResize {
  axis: "row" | "column";
  pointerId: number;
  pointerType: string;
  index: number;
  start: number;
  edge: number;
  delta: number;
}

/** Draws a sheet in its scroller and answers scrolling, keys and the pointer, until released. */
export function mountSheet(
  nodes: {
    Scroller: HTMLDivElement;
    Canvas: HTMLCanvasElement;
    Spacer: HTMLDivElement;
    ColumnHeaders: HTMLDivElement;
    RowHeaders: HTMLDivElement;
  },
  opened: IOpenSheet,
  told: {
    onNotice: (notice: string) => void;
    /** The cells around the selection's focus, for screen readers. */
    onReader: (cells: readonly IReaderCell[]) => void;
    onSelect: (selection: Selection) => void;
    /** A link to a cell of another sheet was followed. */
    onNavigate: (sheet: string, cell: CellAddr) => void;
  },
): () => void {
  const { Scroller: root, Canvas: canvas, Spacer: spacer } = nodes;
  const { Engine: engine, Layout: layout } = opened;
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const controller = new AbortController();
  const { signal } = controller;
  let { info, chartWidth, chartHeight } = layout;
  const sheet = info.activeSheet;
  const frozen = { rows: info.frozenRows, cols: info.frozenCols };
  let painted: Painted | undefined;
  let grid: ReturnType<typeof shiftGrid> | undefined;
  let frame = 0;
  let requested = "";
  let sent = 0;
  let received = 0;
  let dragging = false;
  let resizing: IResize | undefined;
  let resizePending = false;
  let draggedHeader: "row" | "column" | "all" | undefined;
  let pressed: CellAddr | undefined;
  let end: { x: number; y: number } | undefined;
  let left = info.initialScrollX;
  let top = info.initialScrollY;
  let drawn = { x: left, y: top };
  let reachX = 0;
  let reachY = 0;
  let reading: AbortController | undefined;
  let revealing: AbortController | undefined;

  const at = (cell: CellAddr) => selectCell(cell, layout.merges, layout.hidden);
  let selection = opened.Target ? at(opened.Target) : (opened.Selection ?? at({ row: 0, col: 0 }));
  const range = () => coverMerges(normalizeRange(selection), layout.merges);
  const extend = (from: Selection, cell: CellAddr) => extendSelection(from, cell, layout.merges);

  const schedule = () => {
    if (frame || signal.aborted) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      paint();
    });
  };
  const resizeArea = () => {
    const width = Math.min(
      (end?.x ?? Infinity) + (painted?.frame.frozen.width ?? 0),
      Math.max(info.contentWidth, chartWidth, reachX, left + root.clientWidth) + root.clientWidth,
    );
    const height = Math.min(
      (end?.y ?? Infinity) + (painted?.frame.frozen.height ?? 0),
      Math.max(info.contentHeight, chartHeight, reachY, top + root.clientHeight) +
        root.clientHeight,
    );
    spacer.style.width = `${HEADERS.width + width}px`;
    spacer.style.height = `${HEADERS.height + height}px`;
  };

  const requestFrame = (input: SheetFrameRequest, key: string) => {
    requested = key;
    sent += 1;
    const order = sent;
    engine
      .call("frame", input, { key: "frame", signal })
      .then((reply) => {
        if (order < received || signal.aborted) {
          reply?.bitmap.close();
          return;
        }
        received = order;
        if (!reply) {
          if (requested === key) requested = "";
          told.onNotice("These cells could not be drawn. Try scrolling to another area.");
          return;
        }
        const current = {
          x: root.scrollLeft,
          y: root.scrollTop,
          width: root.clientWidth - HEADERS.width,
          height: root.clientHeight - HEADERS.height,
        };
        if (painted && retainCachedViewport(painted.frame.viewport, reply.viewport, current)) {
          reply.bitmap.close();
          if (requested === key) requested = JSON.stringify(painted.request);
          return;
        }
        told.onNotice("");
        painted?.frame.bitmap.close();
        painted = { request: input, frame: reply };
        end = reply.end;
        schedule();
      })
      .catch((cause: unknown) => {
        if (isSupersededError(cause) || signal.aborted) return;
        if (requested === key) requested = "";
        told.onNotice("These cells could not be drawn.");
      });
  };

  const paint = () => {
    const ratio = window.devicePixelRatio || 1;
    const width = root.clientWidth;
    const height = root.clientHeight;
    const size = { width: width - HEADERS.width, height: height - HEADERS.height };
    if (size.width <= 0 || size.height <= 0) return;
    nodes.ColumnHeaders.style.width = `${size.width}px`;
    nodes.RowHeaders.style.height = `${size.height}px`;
    left = root.scrollLeft;
    top = root.scrollTop;
    resizeArea();
    const viewport = { x: left, y: top, ...size };
    drawn = painted ? cachedViewport(painted.frame.viewport, viewport) : viewport;
    const input: SheetFrameRequest = {
      sheet,
      ...viewport,
      ratio,
      offset: { x: 0, y: 0 },
      wider: bufferedViewport(viewport),
    };
    const key = JSON.stringify(input);
    const stale =
      !painted ||
      requested === "" ||
      drawn.x !== left ||
      drawn.y !== top ||
      painted.request.width !== size.width ||
      painted.request.height !== size.height ||
      painted.request.ratio !== ratio;
    if (stale && key !== requested) requestFrame(input, key);

    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    if (!painted) {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }
    paintCells(context, painted, { ratio, headers: HEADERS, ...drawn, ...size });
    grid =
      painted.frame.grid &&
      shiftGrid(painted.frame.grid, frozen, painted.frame.frozen, {
        x: painted.frame.viewport.x - drawn.x,
        y: painted.frame.viewport.y - drawn.y,
      });
    if (!grid) return;
    const { anchor } = selection;
    const selected = range();
    paintSelection(context, {
      grid,
      ratio,
      headers: HEADERS,
      ...size,
      range: selected,
      active: coverMerges(
        { top: anchor.row, left: anchor.col, bottom: anchor.row, right: anchor.col },
        layout.merges,
      ),
    });
    paintHeaders(context, { grid, ratio, headers: HEADERS, width, height, selected });
    if (resizing) paintResize(resizing, { ratio, width, height });
  };
  const paintResize = (
    track: IResize,
    { ratio, width, height }: { ratio: number; width: number; height: number },
  ) => {
    const edge = track.edge + track.delta;
    context.save();
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.strokeStyle = SHEET_GREEN;
    context.lineWidth = 1;
    context.setLineDash([4, 3]);
    context.beginPath();
    if (track.axis === "column") {
      context.moveTo(edge + HEADERS.width, 0);
      context.lineTo(edge + HEADERS.width, height);
    } else {
      context.moveTo(0, edge + HEADERS.height);
      context.lineTo(width, edge + HEADERS.height);
    }
    context.stroke();
    context.restore();
  };

  const read = () => {
    told.onSelect(selection);
    const { focus } = selection;
    reading?.abort();
    reading = new AbortController();
    const firstRow = Math.max(0, focus.row - 5);
    const firstColumn = Math.max(0, focus.col - 3);
    const around = {
      top: firstRow,
      left: firstColumn,
      bottom: Math.min(lastCell.row, firstRow + 10),
      right: Math.min(lastCell.col, firstColumn + 6),
    };
    engine
      .call("cells", { sheet, range: around }, { key: "reader", signal: reading.signal })
      .then((rows) => {
        if (signal.aborted) return;
        told.onReader(
          rows.flatMap((row, r) =>
            row.map((text, c) => ({ Row: firstRow + r, Column: firstColumn + c, Text: text })),
          ),
        );
      })
      .catch(() => undefined);
  };
  const select = (next: Selection) => {
    // A newer selection replaces a jump still waiting for its cell's position.
    revealing?.abort();
    selection = next;
    read();
    schedule();
  };
  const reveal = () => {
    const cell = selection.focus;
    const asked = new AbortController();
    revealing = asked;
    engine
      .call("position", { sheet, cell }, { key: "position", signal: asked.signal })
      .then((position) => {
        if (!position || asked.signal.aborted) return;
        const panes = painted?.frame.frozen ?? { width: 0, height: 0 };
        const place = (start: number, next: number, current: number, visible: number) =>
          start < current ? start : next > current + visible ? next - visible : current;
        const x =
          cell.col < info.frozenCols
            ? left
            : place(
                position.start.x,
                position.next.x,
                left,
                root.clientWidth - HEADERS.width - panes.width,
              );
        const y =
          cell.row < info.frozenRows
            ? top
            : place(
                position.start.y,
                position.next.y,
                top,
                root.clientHeight - HEADERS.height - panes.height,
              );
        reachX = Math.max(reachX, x + root.clientWidth);
        reachY = Math.max(reachY, y + root.clientHeight);
        resizeArea();
        root.scrollTo({ left: Math.max(0, x), top: Math.max(0, y) });
        schedule();
      })
      .catch(() => undefined);
  };

  const pointAt = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left - HEADERS.width,
      y: event.clientY - rect.top - HEADERS.height,
    };
  };
  const cellUnder = (event: PointerEvent) => {
    if (!grid) return undefined;
    const { x, y } = pointAt(event);
    const held = painted?.frame;
    // Ahead of its next frame, a scrolled sheet has a blank strip past the frozen panes.
    if (
      held &&
      ((x >= held.frozen.width && x < held.frozen.width + held.viewport.x - drawn.x) ||
        (y >= held.frozen.height && y < held.frozen.height + held.viewport.y - drawn.y))
    )
      return undefined;
    const cell = cellAtPoint(
      grid,
      Math.max(0, Math.min(x, root.clientWidth - HEADERS.width - 1)),
      Math.max(0, Math.min(y, root.clientHeight - HEADERS.height - 1)),
    );
    return cell ? { cell, x, y } : undefined;
  };
  const resizeUnder = (event: PointerEvent): IResize | undefined => {
    if (!grid || resizePending) return undefined;
    const { x, y } = pointAt(event);
    const axis = x >= 0 && y < 0 ? "column" : y >= 0 && x < 0 ? "row" : undefined;
    if (!axis) return undefined;
    const column = axis === "column";
    const offsets = column ? grid.colOffsets : grid.rowOffsets;
    const indices = column ? grid.colIndices : grid.rowIndices;
    const first = column ? grid.startCol : grid.startRow;
    const point = column ? x : y;
    for (let i = 1; i < offsets.length; i += 1) {
      const edge = offsets[i]!;
      if (edge <= 0 || edge <= offsets[i - 1]! || Math.abs(point - edge) > RESIZE_REACH) continue;
      return {
        axis,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        index: indices?.[i - 1] ?? first + i - 1,
        start: column ? event.clientX : event.clientY,
        delta: 0,
        edge,
      };
    }
    return undefined;
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || resizePending || resizing) return;
    const rect = canvas.getBoundingClientRect();
    // The browser's own scrollbars sit outside the client box.
    if (
      event.clientX >= rect.left + root.clientWidth ||
      event.clientY >= rect.top + root.clientHeight
    )
      return;
    const track = resizeUnder(event);
    if (track) {
      event.preventDefault();
      root.focus({ preventScroll: true });
      root.setPointerCapture(event.pointerId);
      resizing = track;
      pressed = undefined;
      schedule();
      return;
    }
    const found = cellUnder(event);
    if (!found) return;
    root.focus({ preventScroll: true });
    root.setPointerCapture(event.pointerId);
    dragging = true;
    draggedHeader =
      found.x < 0 ? (found.y < 0 ? "all" : "row") : found.y < 0 ? "column" : undefined;
    pressed = draggedHeader || event.shiftKey ? undefined : found.cell;
    const { row, col } = found.cell;
    if (draggedHeader === "all")
      select({ anchor: { row: lastCell.row, col: lastCell.col }, focus: { row: 0, col: 0 } });
    else if (draggedHeader === "row")
      select({ anchor: { row, col: lastCell.col }, focus: { row, col: 0 } });
    else if (draggedHeader === "column")
      select({ anchor: { row: lastCell.row, col }, focus: { row: 0, col } });
    else select(event.shiftKey ? extend(selection, found.cell) : at(found.cell));
  };
  const onPointerMove = (event: PointerEvent) => {
    if (resizing) {
      if (!isPressMove(resizing, event)) return;
      const point = resizing.axis === "column" ? event.clientX : event.clientY;
      resizing.delta = Math.round(point - resizing.start);
      schedule();
      return;
    }
    const hovered = resizeUnder(event);
    root.style.cursor = hovered ? (hovered.axis === "column" ? "col-resize" : "row-resize") : "";
    if (!dragging || draggedHeader === "all") return;
    const found = cellUnder(event);
    if (!found) return;
    select(
      (draggedHeader ? extendTo : extend)(selection, {
        row: draggedHeader === "column" ? 0 : found.cell.row,
        col: draggedHeader === "row" ? 0 : found.cell.col,
      }),
    );
  };
  /** Whether the cell had a link to follow. */
  const followLink = (selected: CellAddr): boolean => {
    const merge = layout.merges.find((item) => contains(item, selected));
    const cell = merge ? { row: merge.top, col: merge.left } : selected;
    // A cell selected by key can be off the painted frame.
    const link =
      painted?.frame.hyperlinks.find((item) => contains(item, cell)) ??
      layout.hyperlinks.find((item) => contains(item, cell));
    if (!link) return false;
    const url = safeExternalHyperlink(link);
    const safe = url && externalUrl(url);
    if (safe) {
      window.open(safe, "_blank", "noopener,noreferrer");
      return true;
    }
    const name = info.sheetNames[sheet] ?? "";
    const internal = link.location && parseHyperlinkLocation(link.location, name);
    if (!internal) return false;
    const destination = { row: internal.row, col: internal.col };
    if (internal.sheetName.toLowerCase() === name.toLowerCase()) {
      select(at(destination));
      reveal();
    } else told.onNavigate(internal.sheetName, destination);
    return true;
  };
  const resizeTrack = (track: IResize) => {
    resizePending = true;
    told.onNotice("Resizing preview...");
    engine
      .call(
        "resize",
        { sheet, axis: track.axis, index: track.index, delta: track.delta },
        { signal },
      )
      .then((next) => {
        if (signal.aborted) return;
        ({ info, chartWidth, chartHeight } = next);
        painted?.frame.bitmap.close();
        painted = undefined;
        grid = undefined;
        // Frames asked for before the resize show the old sizes.
        sent += 1;
        received = sent;
        requested = "";
        end = undefined;
        schedule();
      })
      .catch(() => {
        if (!signal.aborted) told.onNotice("This row or column could not be resized.");
      })
      .finally(() => {
        resizePending = false;
      });
  };
  const onPointerUp = (event: PointerEvent) => {
    if (resizing) {
      if (event.pointerId !== resizing.pointerId) return;
      const track = resizing;
      resizing = undefined;
      root.style.cursor = "";
      root.releasePointerCapture(event.pointerId);
      schedule();
      if (track.delta !== 0) resizeTrack(track);
      return;
    }
    dragging = false;
    const start = pressed;
    pressed = undefined;
    const found = cellUnder(event);
    if (found && start && found.cell.row === start.row && found.cell.col === start.col)
      followLink(found.cell);
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (resizing && event.pointerId !== resizing.pointerId) return;
    dragging = false;
    pressed = undefined;
    resizing = undefined;
    root.style.cursor = "";
    schedule();
  };
  const onPointerLeave = () => {
    if (!dragging && !resizing) root.style.cursor = "";
  };

  const copy = async () => {
    const selected = range();
    const used = layout.used;
    const clipped = {
      ...selected,
      bottom: Math.min(selected.bottom, Math.max(selected.top, used?.bottom ?? 0)),
      right: Math.min(selected.right, Math.max(selected.left, used?.right ?? 0)),
    };
    if (
      (clipped.bottom - clipped.top + 1) * (clipped.right - clipped.left + 1) >
      MAX_COPIED_CELLS
    ) {
      told.onNotice("Select fewer than 200,000 cells to copy.");
      return;
    }
    const text = await engine
      .call("copy", { sheet, range: clipped }, { signal })
      .catch(() => undefined);
    const copied = text !== undefined && !signal.aborted && (await copyText(text));
    if (!copied && !signal.aborted) told.onNotice("The selected cells could not be copied.");
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && (resizing || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      if (!resizing) return;
      root.releasePointerCapture(resizing.pointerId);
      resizing = undefined;
      root.style.cursor = "";
      schedule();
      return;
    }
    if (event.key === "Tab" || event.altKey || event.isComposing) return;
    const command = event.ctrlKey || event.metaKey;
    const { anchor, focus } = selection;
    if (
      event.key === "Enter" &&
      !command &&
      !event.shiftKey &&
      !event.repeat &&
      anchor.row === focus.row &&
      anchor.col === focus.col &&
      followLink(focus)
    ) {
      event.preventDefault();
      return;
    }
    if (command && !event.shiftKey && resolveEventKeys(event).has("c")) {
      event.preventDefault();
      void copy();
      return;
    }
    const { merges, hidden } = layout;
    const action = selectionKeyReducer(
      selection,
      event,
      {
        rows: Math.max((layout.used?.bottom ?? 0) + 1, focus.row + 1),
        cols: Math.max((layout.used?.right ?? 0) + 1, focus.col + 1),
        rowsPerPage: Math.max(1, Math.floor((root.clientHeight - headerHeight) / 20)),
      },
      undefined,
      // Given any, the reducer keeps a range at the sheet's edge instead of collapsing it.
      hidden.rows.length || hidden.columns.length
        ? {
            isRowHidden: (row) => hiddenSpan(row, hidden.rows) !== undefined,
            isColHidden: (col) => hiddenSpan(col, hidden.columns) !== undefined,
          }
        : undefined,
      { mergeAt: (row, col) => merges.find((merge) => contains(merge, { row, col })) ?? null },
    );
    if (action.type !== "move") return;
    event.preventDefault();
    const next = action.selection;
    select(
      next.anchor.row === next.focus.row && next.anchor.col === next.focus.col
        ? at(next.focus)
        : next,
    );
    reveal();
  };

  root.addEventListener("scroll", schedule, { signal });
  root.addEventListener("keydown", onKeyDown, { signal });
  root.addEventListener("pointerdown", onPointerDown, { signal });
  root.addEventListener("pointermove", onPointerMove, { signal });
  root.addEventListener("pointerup", onPointerUp, { signal });
  root.addEventListener("pointercancel", onPointerCancel, { signal });
  root.addEventListener("lostpointercapture", onPointerCancel, { signal });
  root.addEventListener("pointerleave", onPointerLeave, { signal });
  // Moving to a screen of another density resizes the window, not the scroller.
  window.addEventListener("resize", schedule, { signal });
  const observer = new ResizeObserver(schedule);
  observer.observe(root);
  resizeArea();
  root.scrollTo({ left, top });
  if (opened.Target) reveal();
  if (opened.Focus) root.focus({ preventScroll: true });
  read();
  schedule();
  return () => {
    controller.abort();
    reading?.abort();
    revealing?.abort();
    cancelAnimationFrame(frame);
    observer.disconnect();
    painted?.frame.bitmap.close();
  };
}
