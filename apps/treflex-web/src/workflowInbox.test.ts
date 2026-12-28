import type { WorkflowRunNode } from "@t3tools/client-runtime/workflows";
import { describe, expect, it } from "vite-plus/test";

import { minuteAt, workflowQuestion, workflowRun } from "./testing/workflows";
import { inboxLinks, nextRow, questionRows, runPhase } from "./workflowInbox";

const subject = (url: string, kind = "url") => ({
  kind,
  key: url,
  address: url,
  title: "",
  url,
});

describe("the inbox's rows", () => {
  it("reads a subject's kind before its address, and only the address's path", () => {
    const rows = questionRows({
      workflows: [],
      runs: [
        workflowRun("a", "Issue", {
          subject: subject("https://github.com/acme/app/issues/7?next=/pull/8", "issue"),
        }),
        workflowRun("b", "Page", {
          subject: subject("https://example.com/report?next=/pull/8#/issues/9"),
        }),
        workflowRun("c", "PR", { subject: subject("https://github.com/acme/app/pull/8") }),
        workflowRun("d", "Broken", { subject: subject("not a url /pull/8") }),
      ],
      questions: ["a", "b", "c", "d"].map((id, index) => workflowQuestion(id, index)),
    });
    expect(rows.map((row) => row.Item)).toEqual(["issue", "other", "pr", "other"]);
  });

  it("moves on to the next open row, then back, then to nothing", () => {
    const rows = questionRows({
      workflows: [],
      runs: [],
      questions: ["a", "b", "c"].map((id, index) => workflowQuestion(id, index)),
    });
    const [a, b, c] = rows as [(typeof rows)[0], (typeof rows)[0], (typeof rows)[0]];
    expect(nextRow(rows, a.Key, (row) => row !== a)).toBe(b);
    expect(nextRow(rows, c.Key, (row) => row === a)).toBe(a);
    expect(nextRow(rows, c.Key, () => false)).toBeNull();
  });

  it("lists a link once, and not beside the item it opens", () => {
    const url = "https://github.com/acme/app/issues/7";
    const issue = {
      ...subject(url, "issue"),
      address: { projectId: "p-1", tracker: "github", scope: "acme/app", key: "7" },
    };
    const run = workflowRun("a", "Issue", { subject: issue });
    const [row] = questionRows({
      workflows: [],
      runs: [run],
      questions: [
        workflowQuestion("a", 0, {
          request: {
            title: "Close it?",
            choices: ["Yes"],
            links: [
              { label: "The issue", url },
              { label: "Logs", url: "https://example.com/logs" },
            ],
          },
        }),
      ],
    });
    const links = inboxLinks(row!, [issue]);
    expect(links.Items).toEqual([issue]);
    expect(links.External).toEqual([{ Label: "Logs", Url: "https://example.com/logs" }]);
  });

  it("says a run that has long said it's working may be stalled", () => {
    const node: WorkflowRunNode = {
      run: workflowRun("a", "Fix", {
        status: "running",
        progress: {
          done: 1,
          step: { name: "run-tests", kind: "step", startedAt: minuteAt(1) },
        } as never,
      }),
      questions: [],
      children: [],
    };
    const now = Date.parse(minuteAt(10));
    expect(runPhase(node, now).Text).toBe("run tests");
    expect(runPhase(node, now + 10 * 60_000)).toMatchObject({
      Text: "run tests · may be stalled",
      Tone: "input",
      Since: minuteAt(1),
    });
  });
});
