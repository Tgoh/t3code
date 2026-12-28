import { resolveTranscriptCommit } from "@t3tools/client-runtime/voice-input";

import type { ITranscript } from "./Infrastructure/dictation";

/** A field's text with what was said in it, or null when it changed too much to place it. */
export function landedText(
  held: string,
  { Captured, Transcript, Locale }: ITranscript,
): string | null {
  const ownerKey = "field";
  const landed = resolveTranscriptCommit(
    { ownerKey, text: Captured.Text, selection: { start: Captured.Start, end: Captured.End } },
    { ownerKey, text: held, selection: { start: held.length, end: held.length } },
    Transcript,
    Locale,
  );
  return landed.kind === "commit" ? landed.text : null;
}
