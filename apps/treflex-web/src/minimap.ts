import {
  assistantCitationsToPlainText,
  collectAssistantCitations,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";

import type { IWireTurnItem } from "./Infrastructure/wire";
import { markdownLine } from "./markdownLine";
import { type IMessageSpan, TURN_OFFSET } from "./turnSteps";
import { displayText, fromItem } from "./userMessage";

// Follows the resolveTimelineMinimap functions in
// apps/web/src/components/chat/MessagesTimeline.logic.ts.

export const MINIMAP_MIN_MESSAGES = 2;

const MESSAGE_SPACING = 8;
const MIN_HEIGHT_REM = 4;
/** Room for the preview of the first and last message, which is centred on its mark. */
const VERTICAL_ROOM_REM = 14.75;

export function railHeight(messages: number, viewHeight: number, rem: number): number {
  const natural = Math.max(1, (messages - 1) * MESSAGE_SPACING);
  return Math.min(natural, Math.max(MIN_HEIGHT_REM * rem, viewHeight - VERTICAL_ROOM_REM * rem));
}

// Marks are 2px tall; centres 4px apart or closer merge into one bar once layout rounds them.
const MIN_MARK_SPACING = 5;

/** How many marks fit the rail; past that, neighbouring messages share one. */
export function markCount(messages: number, height: number): number {
  return Math.min(messages, Math.max(2, Math.floor(height / MIN_MARK_SPACING) + 1));
}

export function markOf(message: number, messages: number, marks: number): number {
  if (marks >= messages) return message;
  return Math.round((message / (messages - 1)) * (marks - 1));
}

export const topPercent = (index: number, count: number): number =>
  count <= 1 ? 0 : (index / (count - 1)) * 100;

/** The message `offset` pixels down a rail `height` tall. */
export function messageAt(offset: number, height: number, messages: number): number {
  const progress = height <= 0 ? 0 : Math.max(0, Math.min(1, offset / height));
  return Math.round(progress * (messages - 1));
}

const PERSISTENT_GUTTER = 48;
const HIT_LEFT = 32;
const HIT_MAX_WIDTH = 40;
const ARROW_REACH = 14;

export interface IHitStrip {
  Left: number;
  Width: number;
  /** Whether the gutter has room for the marks to stay on show, not only under the pointer. */
  Persistent: boolean;
  /** Whether it has room for the arrows above and below the marks. */
  Arrows: boolean;
}

export function hitStrip(gutter: number): IHitStrip {
  const room = Math.max(0, Math.floor(gutter));
  const wide = room >= HIT_LEFT + ARROW_REACH;
  return {
    Left: wide ? HIT_LEFT : 0,
    Width: wide ? Math.min(HIT_MAX_WIDTH, room - HIT_LEFT) : Math.min(8, room),
    Persistent: gutter >= PERSISTENT_GUTTER,
    Arrows: wide,
  };
}

export interface IMinimapPlace {
  /** The turns in view, as the indices of their messages. */
  First: number;
  Last: number;
  /** The message being read, or null above the first. */
  Current: number | null;
}

/**
 * Where a view `height` tall is among the messages. `spans` are the rendered ones, measured from
 * its top and in order, and `above` counts the messages that aren't rendered, all before them.
 */
export function minimapPlace(
  spans: readonly IMessageSpan[],
  above: number,
  height: number,
): IMinimapPlace {
  const from = (test: (span: IMessageSpan) => boolean) => {
    let low = 0;
    let high = spans.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (test(spans[middle]!)) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  const last = above + from((span) => span.Top >= height) - 1;
  const first = above + from((span) => span.Top > 0) - 1;
  // The extra pixel absorbs scroll rounding, as in `turnStep`.
  const reading = from((span) => span.Bottom > TURN_OFFSET + 1);
  const shown = spans[reading] !== undefined && spans[reading].Top < height;
  const current = above + (shown ? reading : reading - 1);
  return { First: Math.max(0, first), Last: last, Current: current < 0 ? null : current };
}

/**
 * The drawn messages that follow one another around the view. Messages in between can be undrawn, as
 * one the reader used far away stays drawn.
 */
export function drawnNear<T extends IMessageSpan & { Index: number }>(
  drawn: readonly T[],
  height: number,
): T[] {
  let at = Math.max(
    0,
    drawn.findLastIndex((span) => span.Top < height),
  );
  let end = at + 1;
  while (at > 0 && drawn[at - 1]!.Index === drawn[at]!.Index - 1) at -= 1;
  while (end < drawn.length && drawn[end]!.Index === drawn[end - 1]!.Index + 1) end += 1;
  return drawn.slice(at, end);
}

export const samePlace = (left: IMinimapPlace | null, right: IMinimapPlace | null): boolean =>
  left?.First === right?.First && left?.Last === right?.Last && left?.Current === right?.Current;

// Follows apps/web/src/components/chat/timelineMinimapItems.ts.

export interface ITurnPreview {
  Prompt: string;
  Reply: string;
}

const PREVIEW_LENGTH = 1_500;

const cut = (text: string): string =>
  text.slice(0, splitsSurrogatePair(text, PREVIEW_LENGTH) ? PREVIEW_LENGTH - 1 : PREVIEW_LENGTH);

const literal = (text: string): string => text.replace(/[!-/:-@[-`{-~]/g, "\\$&");

function promptLine(text: string): string {
  let markdown = replaceComposerContextReferences(text, (reference) => literal(reference.label));
  for (const { source } of collectAssistantCitations(markdown))
    markdown = markdown.replace(source, () => literal(assistantCitationsToPlainText(source)));
  return cut(markdownLine(cut(markdown), { Literal: true }));
}

/** What a user message says and how its turn answered it, each on one line. */
export function turnPreview(
  ids: readonly string[],
  itemAt: (id: string) => IWireTurnItem | undefined,
  messageId: string,
): ITurnPreview {
  const message = itemAt(messageId);
  let reply = "";
  for (let index = ids.indexOf(messageId) + 1; index < ids.length; index += 1) {
    const item = itemAt(ids[index]!);
    if (item?.type === "user_message") break;
    if (item?.type === "assistant_message" && /\S/.test(item.text)) reply = item.text;
  }
  return {
    Prompt: message?.type === "user_message" ? promptLine(displayText(fromItem(message))) : "",
    Reply: markdownLine(cut(reply)),
  };
}
