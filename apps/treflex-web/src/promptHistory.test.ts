import { describe, expect, it } from "vite-plus/test";

import { promptHistoryEntries, stepPromptHistory } from "./promptHistory";
import type { ISentMessage } from "./userMessage";

const sent = (id: string, text: string, at: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    role: "user",
    text,
    attachments: [],
    createdAt: at,
    ...extra,
  }) as unknown as ISentMessage & {
    id: string;
    role: string;
    createdAt: string;
  };

describe("prompt history", () => {
  it("recalls the user's own prompts oldest to newest, collapsing repeats", () => {
    const entries = promptHistoryEntries([
      sent("m3", "second", "2026-01-03"),
      sent("m1", "first", "2026-01-01"),
      sent("m2", "first", "2026-01-02"),
      { ...sent("a1", "reply", "2026-01-04"), role: "assistant" },
      sent("m4", "Ultrathink:\nthink hard", "2026-01-05"),
      sent("m5", "", "2026-01-06"),
    ]);
    expect(entries).toEqual([
      { Id: "m2", Prompt: "first" },
      { Id: "m3", Prompt: "second" },
      { Id: "m4", Prompt: "think hard" },
    ]);
  });

  it("brings a prompt's context back with it", () => {
    const context = { version: 1, records: [{ contextId: "c-1", kind: "review-comment" }] };
    const entries = promptHistoryEntries([sent("m1", "first", "2026-01-01", { context })]);
    const step = stepPromptHistory({
      Direction: "backward",
      Entries: entries,
      Position: null,
      Current: "",
    });
    expect(step).toMatchObject({ Prompt: "first", Context: context });
  });

  it("puts prompts from history pages before the snapshot's messages", () => {
    const paged = (id: string, text: string) =>
      ({ id, text, createdBy: "user" }) as unknown as ISentMessage & { id: string };
    const entries = promptHistoryEntries(
      [sent("m3", "newest", "2026-01-03")],
      [paged("m1", "oldest"), paged("m2", "older")],
    );
    expect(entries.map((entry) => entry.Prompt)).toEqual(["oldest", "older", "newest"]);
  });

  it("keeps a multi-line prompt's first-line indent", () => {
    const entries = promptHistoryEntries([
      sent("m1", "\n  indented\n  next  ", "2026-01-01"),
      sent("m2", "Ultrathink:\n  deep\n  more", "2026-01-02"),
    ]);
    expect(entries.map((entry) => entry.Prompt)).toEqual(["  indented\n  next", "  deep\n  more"]);
  });

  it("steps back from an empty draft, forward past the newest to empty, and stops once edited", () => {
    const entries = [
      { Id: "m1", Prompt: "first" },
      { Id: "m2", Prompt: "second" },
    ];
    const back = stepPromptHistory({
      Direction: "backward",
      Entries: entries,
      Position: null,
      Current: "",
    });
    expect(back?.Prompt).toBe("second");
    const older = stepPromptHistory({
      Direction: "backward",
      Entries: entries,
      Position: back!.Position,
      Current: "second",
    });
    expect(older?.Prompt).toBe("first");
    expect(
      stepPromptHistory({
        Direction: "backward",
        Entries: entries,
        Position: older!.Position,
        Current: "first",
      }),
    ).toBeNull();
    const newer = stepPromptHistory({
      Direction: "forward",
      Entries: entries,
      Position: back!.Position,
      Current: "second",
    });
    expect(newer).toEqual({ Position: null, Prompt: "" });
    expect(
      stepPromptHistory({
        Direction: "backward",
        Entries: entries,
        Position: back!.Position,
        Current: "second, edited",
      }),
    ).toBeNull();
    expect(
      stepPromptHistory({ Direction: "forward", Entries: entries, Position: null, Current: "" }),
    ).toBeNull();
  });
});
