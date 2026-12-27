import { TerminalContextRecord } from "@t3tools/contracts";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { addTerminalSelection, terminalSelection } from "./terminalSelection";
import { connect } from "./testing/server";

const isTerminalContextRecord = Schema.is(TerminalContextRecord);

describe("a selection in the terminal", () => {
  it("counts lines from the top of the scrollback, without the blank ones at its ends", () => {
    expect(
      terminalSelection("\r\n$ ls\r\na.ts\r\n\r\n", 508, ["", "$ ls", "a.ts", "", ""]),
    ).toEqual({ Text: "$ ls\na.ts", LineStart: 510, LineEnd: 511 });
  });

  it("counts every row a long line wraps onto", () => {
    expect(terminalSelection("one long line", 0, ["one lo", "ng lin", "e"])).toMatchObject({
      LineStart: 1,
      LineEnd: 3,
    });
  });

  it("is nothing when only blank lines are selected", () => {
    expect(terminalSelection("\r\n\r\n", 4, ["", "", ""])).toBeNull();
  });

  const drafting = async () => {
    const server = await connect();
    await server.open();
    return {
      session: server.session,
      add: (Text: string, LineStart: number, LineEnd: number) =>
        server.runtime.dispatch(addTerminalSelection, server.sessionId(), "term-1", "Terminal 1", {
          Text,
          LineStart,
          LineEnd,
        }),
    };
  };

  it("goes in the message as a chip of its own each time, with its lines and text", async () => {
    const at = await drafting();
    await at.add("$ ls\na.ts", 509, 514);
    await at.add("$ ls", 509, 509);
    const [first, second] = at.session().Contexts;
    expect(first).toMatchObject({
      kind: "terminal",
      label: "Terminal 1 lines 509-514",
      terminalId: "term-1",
      terminalLabel: "Terminal 1",
      lineStart: 509,
      lineEnd: 514,
      text: "$ ls\na.ts",
    });
    expect(second).toMatchObject({ label: "Terminal 1 line 509", text: "$ ls" });
    expect(first!.contextId).not.toBe(second!.contextId);
    for (const record of [first!, second!])
      expect(at.session().Draft).toContain(formatComposerContextReference(record));
  });

  it("is cut to what a message can carry", async () => {
    const at = await drafting();
    await at.add("x".repeat(70_000), 1, 900);
    const [record] = at.session().Contexts;
    expect(record).toMatchObject({ text: expect.stringMatching(/x\n… truncated …$/) });
    expect(isTerminalContextRecord(record)).toBe(true);
  });
});
