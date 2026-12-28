import type { ClientSettings } from "@t3tools/contracts";

// Follows resolveThreadDetailsCardLayout in apps/web/src/components/chat/threadDetailsCardLayout.ts
// and the lane in resolveChatCanvasLayout in chatCanvasLayout.ts. The rem sizes match
// --thread-details-panel-width, --gutter and --chat-content-max-width in styles.css.
const CARD_WIDTH_REM = 17.5;
const GUTTER_REM = 3;
const MIN_CHAT_WIDTH_REM = 40;
const MAX_CHAT_WIDTH_REM = { comfortable: 46, wide: 72, full: Number.POSITIVE_INFINITY };
export const DETAILS_CARD_GAP = 12;
const DETAILS_CARD_CLEARANCE = 32;
const MIN_CARD_HEIGHT = 160;

export const detailsCardWidth = (fontSize: number): number => CARD_WIDTH_REM * fontSize;
export const minChatWidth = (fontSize: number): number => MIN_CHAT_WIDTH_REM * fontSize;

export interface IChatLane {
  /** How far the chat lane moves from the middle to clear what's beside it, in pixels. */
  Shift: number;
  /** The chat lane's width beside it, or null when that leaves the lane alone. */
  LaneWidth: number | null;
}

export interface IDetailsLayout extends IChatLane {
  Inline: boolean;
}

export function detailsLayout(input: {
  Width: number;
  Height: number;
  /** The interface font's size, which every rem follows. */
  FontSize: number;
  ChatWidth: ClientSettings["chatWidth"];
  Open: boolean;
}): IDetailsLayout {
  const { Width: width, FontSize: fontSize } = input;
  const padding = GUTTER_REM * fontSize;
  const laneRight = width - DETAILS_CARD_GAP - detailsCardWidth(fontSize) - DETAILS_CARD_CLEARANCE;
  const fits =
    laneRight - padding >= minChatWidth(fontSize) &&
    input.Height - DETAILS_CARD_GAP * 2 >= MIN_CARD_HEIGHT;
  if (!fits || !input.Open) return { Inline: fits, Shift: 0, LaneWidth: null };
  const maxChatWidth = MAX_CHAT_WIDTH_REM[input.ChatWidth] * fontSize;
  const centeredWidth = Math.max(0, Math.min(maxChatWidth, width - padding * 2));
  const laneWidth = Math.max(0, Math.min(centeredWidth, laneRight - padding));
  const centerLeft = (width - laneWidth) / 2;
  const left = Math.max(padding, Math.min(centerLeft, laneRight - laneWidth));
  return {
    Inline: true,
    Shift: Math.min(0, left - centerLeft),
    LaneWidth: laneWidth < centeredWidth ? laneWidth : null,
  };
}
