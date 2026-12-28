import type { IFloatPlace } from "./Browser";
import { isPressMove } from "./pressPointer";
import { type IChatLane, previewLane } from "./threadDetailsLayout";

// Follows previewMiniPlayerLayout.ts and previewMiniPlayerGesture.ts in
// apps/web/src/components/preview, and resolveChatCanvasLayout in components/chat/chatCanvasLayout.ts.

const GAP = 12;
const DEFAULT_SIDE = 320;
const MIN_SIZE = { width: 240, height: 150 };
const CARD_CLEARANCE = 32;
const TAP_SLOP_PX = 6;

export interface ISize {
  width: number;
  height: number;
}

export interface IFrame extends IFloatPlace, ISize {}

interface ISpan {
  left: number;
  right: number;
}

interface IObstacles {
  composer: (ISpan & { height: number }) | null;
  card: (ISpan & { bottom: number }) | null;
}

export type IResizeDirection =
  | "north"
  | "northeast"
  | "east"
  | "southeast"
  | "south"
  | "southwest"
  | "west"
  | "northwest";

const CLEAR: IObstacles = { composer: null, card: null };

const spanOf = (x: number, width: number): ISpan => ({ left: x, right: x + width });
const spansOverlap = (a: ISpan, b: ISpan): boolean => a.left < b.right && a.right > b.left;

const floorFor = (span: ISpan, stage: ISize, { composer }: IObstacles): number =>
  composer !== null && spansOverlap(span, composer) ? stage.height - composer.height : stage.height;

const ceilingFor = (span: ISpan, { card }: IObstacles): number =>
  card !== null && spansOverlap(span, card) ? card.bottom : 0;

const roomFor = (stage: ISize, obstacles: IObstacles, span: ISpan | null): ISize => ({
  width: stage.width - GAP * 2,
  height:
    (span === null
      ? stage.height - (obstacles.composer?.height ?? 0)
      : floorFor(span, stage, obstacles) - ceilingFor(span, obstacles)) -
    GAP * 2,
});

const leastWidth = (source: ISize): number => (MIN_SIZE.height * source.width) / source.height;

/** The size nearest `desired` wide that keeps the page's shape. */
function fitWidth(desired: number, source: ISize, most: ISize, least = leastWidth(source)): ISize {
  const ratio = source.width / source.height;
  const width = Math.min(
    Math.max(desired, least),
    Math.max(1, most.width),
    Math.max(1, most.height * ratio),
  );
  return { width: Math.round(width), height: Math.round(width / ratio) };
}

const clampInside = (place: IFloatPlace, stage: ISize, player: ISize, leastX = GAP) => ({
  x: Math.min(Math.max(place.x, leastX, GAP), Math.max(GAP, stage.width - player.width - GAP)),
  y: Math.min(Math.max(place.y, GAP), Math.max(GAP, stage.height - player.height - GAP)),
});

function hits(place: IFloatPlace, player: ISize, stage: ISize, obstacles: IObstacles): boolean {
  const span = spanOf(place.x, player.width);
  return (
    place.y + player.height > floorFor(span, stage, obstacles) ||
    place.y < ceilingFor(span, obstacles)
  );
}

/** The nearest place inside the stage that's clear of the obstacles, where there is one. */
function clampPlace(
  place: IFloatPlace,
  stage: ISize,
  player: ISize,
  obstacles: IObstacles = CLEAR,
  leastX = GAP,
): IFloatPlace {
  const inside = clampInside(place, stage, player, leastX);
  if (!hits(inside, player, stage, obstacles)) return inside;
  const fitRows = (x: number): IFloatPlace => {
    const span = spanOf(x, player.width);
    const lowest = floorFor(span, stage, obstacles) - GAP - player.height;
    return {
      x,
      y: Math.min(
        stage.height - GAP - player.height,
        Math.max(Math.min(inside.y, lowest), ceilingFor(span, obstacles) + GAP, GAP),
      ),
    };
  };
  let best = fitRows(inside.x);
  let nearest = hits(best, player, stage, obstacles)
    ? Number.POSITIVE_INFINITY
    : Math.abs(best.y - inside.y);
  const span = spanOf(inside.x, player.width);
  for (const obstacle of [obstacles.composer, obstacles.card]) {
    if (obstacle === null || !spansOverlap(span, obstacle)) continue;
    for (const x of [obstacle.left - GAP - player.width, obstacle.right + GAP]) {
      const beside = fitRows(x);
      if (clampInside(beside, stage, player, leastX).x !== x) continue;
      if (hits(beside, player, stage, obstacles)) continue;
      const distance = Math.abs(x - inside.x) + Math.abs(beside.y - inside.y);
      if (distance >= nearest) continue;
      best = beside;
      nearest = distance;
    }
  }
  return best;
}

interface IPlayer {
  /** The dragged width, or null for the default. */
  width: number | null;
  /** Where it was dragged to, or null for the bottom right. */
  place: IFloatPlace | null;
  /** The size of the page it shows, whose shape it keeps. */
  source: ISize;
}

function frameOf(player: IPlayer, stage: ISize, obstacles: IObstacles = CLEAR): IFrame {
  const { width, place, source } = player;
  const placed = place !== null && width !== null;
  const size = fitWidth(
    width ?? Math.min(DEFAULT_SIDE, (DEFAULT_SIDE * source.width) / source.height),
    source,
    roomFor(
      stage,
      placed ? { ...obstacles, card: null } : obstacles,
      placed ? spanOf(clampInside(place, stage, { width, height: 0 }).x, width) : null,
    ),
    width ?? undefined,
  );
  const { card } = obstacles;
  const at = (held: ISize): IFrame => {
    const anchor =
      place ??
      (card === null
        ? { x: stage.width - GAP - held.width, y: GAP }
        : { x: card.right - held.width, y: card.bottom + GAP });
    return { ...clampPlace(anchor, stage, held, obstacles), ...held };
  };
  const frame = at(size);
  if (width !== null || !hits(frame, size, stage, obstacles)) return frame;
  const room = roomFor(stage, obstacles, spanOf(frame.x, size.width));
  return room.height < MIN_SIZE.height ? frame : at(fitWidth(size.width, source, room));
}

export interface IFloatStage {
  stage: ISize;
  /** The room kept either side of the chat. */
  padding: number;
  maxChatWidth: number;
  minChatWidth: number;
  maxPreviewWidth: number;
  composerHeight: number;
  /** The open details card in the corner. */
  card: IObstacles["card"];
}

/** Where the player sits over the chat, and how the chat makes room for it. */
export function floatLayout(
  player: IPlayer,
  {
    stage,
    padding,
    maxChatWidth,
    minChatWidth,
    maxPreviewWidth,
    composerHeight,
    card,
  }: IFloatStage,
): { Frame: IFrame; Lane: IChatLane } {
  const centeredWidth = Math.max(0, Math.min(maxChatWidth, stage.width - padding * 2));
  const laneRight = card === null ? stage.width - padding : card.left - CARD_CLEARANCE;
  const normalWidth = Math.max(0, Math.min(centeredWidth, laneRight - padding));
  const normalLeft = Math.max(
    padding,
    Math.min((stage.width - normalWidth) / 2, laneRight - normalWidth),
  );
  const normal = { left: normalLeft, width: normalWidth };
  const sized = player.width !== null;
  const canReflow =
    normalWidth === centeredWidth &&
    stage.width > padding + minChatWidth + MIN_SIZE.width + GAP * 2;

  let frame = frameOf(player, stage);
  const leastX =
    sized || !canReflow || stage.width <= padding + minChatWidth + frame.width + GAP * 2
      ? GAP
      : padding + minChatWidth + GAP;
  if (player.place === null) frame = { ...frame, y: stage.height - frame.height - GAP };
  if (sized && composerHeight > 0) {
    const narrowed = Math.max(GAP, normalWidth - Math.min(normalWidth, minChatWidth));
    const lift = Math.min(1, Math.max(0, (padding + normalWidth + GAP - frame.x) / narrowed));
    if (lift > 0)
      frame = frameOf(
        { width: frame.width, place: frame, source: player.source },
        { ...stage, height: Math.max(GAP * 2 + 1, stage.height - composerHeight * lift) },
      );
  }
  const preferred = { ...frame, ...clampPlace(frame, stage, frame, CLEAR, leastX) };
  // A dragged player may cover the card.
  const avoided = player.place === null ? card : null;
  frame = {
    ...frame,
    ...clampPlace(frame, stage, frame, { composer: null, card: avoided }, leastX),
  };

  const beside = (held: IFrame) => {
    if (held.x >= normalLeft + normalWidth + GAP) return normal;
    if (!canReflow) return null;
    const width = Math.min(maxChatWidth, held.x - GAP - padding);
    if (width >= minChatWidth) return { left: Math.min(normalLeft, held.x - GAP - width), width };
    const start = held.x + held.width + GAP;
    if (start <= normalLeft) return normal;
    const endWidth = Math.min(maxChatWidth, laneRight - start);
    return endWidth >= minChatWidth ? { left: start, width: endWidth } : null;
  };
  let chat = beside(frame);
  if (chat === null && card !== null) {
    chat = beside(preferred);
    if (chat !== null) frame = preferred;
  }
  const covered = chat === null;
  if (chat === null && sized && canReflow) {
    const width = Math.min(normalWidth, minChatWidth);
    const onLeft = frame.x + frame.width / 2 < (padding + laneRight) / 2;
    chat = { left: onLeft ? laneRight - width : padding, width };
  } else if (chat === null) {
    chat = normal;
    const composer = { ...spanOf(chat.left, chat.width), height: composerHeight };
    const obstacles = { composer, card: avoided };
    frame = frameOf(player, stage, obstacles);
    // At the top: lower down, a player over the chat hides its newest lines.
    const place = player.place ?? frame;
    frame = { ...frame, ...clampPlace(place, stage, frame, obstacles, leastX) };
    if (
      spansOverlap(spanOf(frame.x, frame.width), composer) &&
      frame.y + frame.height > stage.height - composerHeight
    )
      frame = { ...frame, ...clampPlace(frame, stage, frame, { composer, card: null }, leastX) };
  }
  const frameEnd = frame.x + frame.width + GAP;
  const room =
    frameEnd <= chat.left
      ? { left: frameEnd, right: laneRight }
      : { left: padding, right: Math.min(laneRight, frame.x - GAP) };
  return {
    Frame: frame,
    Lane: {
      Shift: chat.left + chat.width / 2 - stage.width / 2,
      LaneWidth: chat.width,
      Preview: covered ? null : previewLane(chat, room, maxPreviewWidth),
    },
  };
}

function resized(
  start: IFrame,
  direction: IResizeDirection,
  delta: IFloatPlace,
  source: ISize,
  stage: ISize,
): IFrame {
  const east = direction.includes("east");
  const west = direction.includes("west");
  const north = direction.includes("north");
  const south = direction.includes("south");
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  const most = {
    width: west ? right - GAP : stage.width - GAP - (east ? start.x : GAP),
    height: north ? bottom - GAP : stage.height - GAP - (south ? start.y : GAP),
  };
  const width = start.width + (east ? delta.x : west ? -delta.x : 0);
  const height = start.height + (south ? delta.y : north ? -delta.y : 0);
  const ratio = source.width / source.height;
  // A corner projects onto the page's diagonal: following the longer axis jumps when they disagree.
  const desired =
    (east || west) && (north || south)
      ? (width + height / ratio) / (1 + 1 / ratio ** 2)
      : east || west
        ? width
        : height * ratio;
  const size = fitWidth(desired, source, most, Math.min(start.width, leastWidth(source)));
  const place = {
    x: west ? right - size.width : start.x,
    y: north ? bottom - size.height : start.y,
  };
  return { ...clampPlace(place, stage, size), ...size };
}

export interface IFloatGesture {
  Press: { pointerId: number; pointerType: string; clientX: number; clientY: number };
  Frame: IFrame;
  /** The handle that resizes the player, or null for a drag. */
  Direction: IResizeDirection | null;
  /** The page's size when the gesture began, whose shape a resize keeps to its end. */
  Source: ISize;
  Moved: boolean;
}

/** Where a pointer move takes the player, "end" when its button was let go unseen, or null. */
export function stepGesture(
  gesture: IFloatGesture,
  pointer: PointerEvent,
  stage: ISize,
): IFrame | "end" | null {
  const { Press, Frame, Direction } = gesture;
  if (!isPressMove(Press, pointer)) return null;
  if ((pointer.buttons & 1) === 0) return "end";
  const delta = { x: pointer.clientX - Press.clientX, y: pointer.clientY - Press.clientY };
  if (!gesture.Moved && Math.hypot(delta.x, delta.y) < TAP_SLOP_PX) return null;
  if (Direction !== null) return resized(Frame, Direction, delta, gesture.Source, stage);
  return {
    ...Frame,
    ...clampPlace({ x: Frame.x + delta.x, y: Frame.y + delta.y }, stage, Frame),
  };
}

/** The frame a finished resize leaves, in the page's new shape if that changed under it. */
export function settledFrame(
  frame: IFrame,
  { Direction, Source }: IFloatGesture,
  source: ISize,
  stage: ISize,
): IFrame {
  if (Direction === null || Source.width * source.height === source.width * Source.height)
    return frame;
  return resized(frame, Direction, { x: 0, y: 0 }, source, stage);
}
