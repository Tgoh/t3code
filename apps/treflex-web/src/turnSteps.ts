/** The gap a step leaves above the message it lands on. */
export const TURN_OFFSET = 24;

export interface IMessageSpan {
  Top: number;
  Bottom: number;
}

// Follows resolveTimelineMinimapCurrentIndex in apps/web/src/components/chat/MessagesTimeline.logic.ts,
// refreshMinimap in MessagesTimeline.tsx, and `step` in TimelineMinimap.tsx.
/**
 * The index of the user message one turn before or after the one being read. `messages` are the
 * rendered ones, measured from the top of a view `height` tall. An index below 0 is for a message
 * above them, and one past the end for none.
 */
export function turnStep(
  messages: readonly IMessageSpan[],
  height: number,
  direction: "previous" | "next",
): number {
  // The extra pixel absorbs scroll rounding, or a second step would land on the same message.
  const first = messages.findIndex((message) => message.Bottom > TURN_OFFSET + 1);
  const current =
    first === -1 ? messages.length - 1 : messages[first]!.Top < height ? first : first - 1;
  return current + (direction === "next" ? 1 : -1);
}
