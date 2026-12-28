import { COMPOSER_CONTEXT_TERMINAL_TEXT_MAX_CHARS } from "@t3tools/contracts";
import {
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { action, type ActionGenerator } from "treflex";

import type { IContextRecord } from "./contextRecords";
import { randomId } from "./Infrastructure/randomId";
import { addContextRecord, type IThreadSession } from "./ThreadSession";

export interface ITerminalSelection {
  Text: string;
  /** The first and last lines with text, counted from 1 at the top of the scrollback. */
  LineStart: number;
  LineEnd: number;
}

const TRUNCATION_MARKER = "\n… truncated …";

function clamp(text: string): string {
  if (text.length <= COMPOSER_CONTEXT_TERMINAL_TEXT_MAX_CHARS) return text;
  let end = COMPOSER_CONTEXT_TERMINAL_TEXT_MAX_CHARS - TRUNCATION_MARKER.length;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}${TRUNCATION_MARKER}`;
}

// Follows readSelectionAction and terminalSelectionLineRange in
// apps/web/src/components/ThreadTerminalDrawer.tsx.
/**
 * What's selected in an emulator, or null for blank lines only. `rows` holds one string per screen
 * row, from `startRow` counted from 0, where `text` joins the rows a long line wraps onto.
 */
export function terminalSelection(
  text: string,
  startRow: number,
  rows: readonly string[],
): ITerminalSelection | null {
  const Text = text.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");
  if (Text === "") return null;
  const first = rows.findIndex((row) => row !== "");
  const last = rows.findLastIndex((row) => row !== "");
  return {
    Text,
    LineStart: startRow + 1 + Math.max(0, first),
    LineEnd: startRow + 1 + Math.max(0, last),
  };
}

// Follows terminalContextRecord in apps/web/src/lib/composerContextRecords.ts and
// formatTerminalContextLabel in apps/web/src/lib/terminalContext.ts.
function recordOf(
  terminalId: string,
  terminalLabel: string,
  { Text, LineStart, LineEnd }: ITerminalSelection,
): IContextRecord {
  const lines = LineStart === LineEnd ? `line ${LineStart}` : `lines ${LineStart}-${LineEnd}`;
  return {
    version: 1,
    contextId: toKindScopedComposerContextId("terminal", randomId()),
    kind: "terminal",
    label: sanitizeComposerContextLabel(`${terminalLabel} ${lines}`, "terminal"),
    terminalId,
    terminalLabel,
    lineStart: LineStart,
    lineEnd: LineEnd,
    text: clamp(Text),
  };
}

/** Puts what's selected in a shell in the message, as a chip at the caret. */
export const addTerminalSelection = action(
  function* addTerminalSelection(
    draft: IThreadSession,
    terminalId: string,
    terminalLabel: string,
    selection: ITerminalSelection,
  ): ActionGenerator {
    yield* addContextRecord(draft, recordOf(terminalId, terminalLabel, selection));
  },
  { redactArgs: true },
);
