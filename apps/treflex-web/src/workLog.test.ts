import { describe, expect, it } from "vite-plus/test";

import { toolGroupAction } from "@t3tools/client-runtime/work-log/presentation";
import { formatSearchToolLabel } from "@t3tools/shared/toolActivity";

import type { IWireTurnItem } from "./Infrastructure/wire";
import {
  answeredQuestions,
  formatWorkspaceRelativePath,
  type IWorkLogEntry,
  liveWorkEntryLabel,
  workEntryDisplayLabel,
  workEntryIcon,
  workEntrySeverity,
  workGroupIcon,
  workLogEntry,
} from "./workLog";

describe("work log labels", () => {
  it("leaves a home path as written rather than joining it to the workspace", () => {
    expect(formatWorkspaceRelativePath("~/.claude/settings.json", "/work/app")).toBe(
      "~/.claude/settings.json",
    );
    expect(formatWorkspaceRelativePath("src/a.ts", "/work/app")).toBe("app/src/a.ts");
  });

  it("names a command run that carries no command by its status", () => {
    const entry = {
      id: "e",
      createdAt: "2026-01-01T00:00:00.000Z",
      label: "Command",
      tone: "tool",
      itemType: "command_execution",
      toolLifecycleStatus: "inProgress",
    } as unknown as IWorkLogEntry;
    expect(liveWorkEntryLabel(entry, undefined, true)).toBe("Running command");
  });

  const wire = (item: Record<string, unknown>) =>
    workLogEntry({
      id: "i",
      runId: "r",
      startedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      title: null,
      ...item,
    } as unknown as IWireTurnItem);

  it("leads a described command with its status", () => {
    const entry = wire({
      type: "command_execution",
      status: "running",
      input: "vp test run",
      description: "Run the tests",
    });
    expect(workEntryDisplayLabel(entry, undefined)).toBe("Running · Run the tests");
    expect(liveWorkEntryLabel(entry, undefined, true)).toBe("Running · Run the tests");
    expect(workEntryDisplayLabel({ ...entry, toolLifecycleStatus: "completed" }, undefined)).toBe(
      "Run the tests",
    );
  });

  it("says a one-file change created or edited the file", () => {
    const change = (operation: string) =>
      wire({
        type: "file_change",
        status: "completed",
        fileName: "/work/app/src/a.ts",
        changes: [{ path: "/work/app/src/a.ts", operation }],
      });
    expect(workEntryDisplayLabel(change("add"), "/work/app")).toBe("Created app/src/a.ts");
    expect(workEntryDisplayLabel(change("modify"), "/work/app")).toBe("Edited app/src/a.ts");
  });

  it("labels a glob search by its pattern", () => {
    const entry = wire({
      type: "file_search",
      status: "completed",
      title: formatSearchToolLabel({ globPattern: "**/*.ts" }),
      pattern: "**/*.ts",
    });
    expect(toolGroupAction(entry)).toBe("file-search");
    expect(workEntryDisplayLabel(entry, undefined)).toBe(entry.label);
  });

  it("reads a declined tool as declined, not stopped", () => {
    const entry = wire({
      type: "command_execution",
      status: "cancelled",
      input: "rm -rf build",
      toolNonExecutionKind: "declined",
    });
    expect(entry.toolLifecycleStatus).toBe("declined");
    expect(wire({ type: "command_execution", status: "cancelled", input: "ls" })).toMatchObject({
      toolLifecycleStatus: "stopped",
    });
  });

  it("folds separators and case only under a Windows root", () => {
    expect(formatWorkspaceRelativePath("C:\\Work\\App\\src\\a.ts", "c:/work/app")).toBe(
      "app/src/a.ts",
    );
    expect(formatWorkspaceRelativePath("src/a\\b.ts", "/work/app")).toBe("app/src/a\\b.ts");
    expect(formatWorkspaceRelativePath("/WORK/APP/a.ts", "/work/app")).toBe("/WORK/APP/a.ts");
  });

  it("draws a warning and a provider error with the alert, and a failed tool with its own icon", () => {
    const notice = wire({
      type: "system_notice",
      status: "completed",
      level: "warning",
      message: "Slow",
    });
    expect(workEntrySeverity(notice)).toBe("warning");
    expect(workEntryIcon(notice).Name).toBe("circle-alert");
    const failure = { class: "provider", message: "overloaded" };
    const error = wire({ type: "error", status: "failed", failure });
    expect(workEntrySeverity(error)).toBe("error");
    const command = wire({ type: "command_execution", status: "failed", input: "vp test run" });
    expect(workEntrySeverity(command)).toBeNull();
    expect(workEntryIcon(command).Name).toBe("terminal");
  });

  it("gives a group the icon and surface of its first sourced tool", () => {
    const at = (extra: object) =>
      ({
        ...wire({ type: "dynamic_tool", status: "completed", input: {} }),
        ...extra,
      }) as IWorkLogEntry;
    const site = { _tag: "website", pageUrl: "https://a.test" } as const;
    const source = { key: "a", name: "A", icon: site };
    expect(
      workGroupIcon([at({}), at({ toolSource: source, toolSurface: "browser" })]),
    ).toMatchObject({ Name: "browser", Icon: site });
  });

  it("counts a single provider retry in the singular", () => {
    const entry = wire({
      type: "error",
      status: "completed",
      failure: { class: "provider", message: "overloaded" },
      retry: { attempt: 1, maxAttempts: 3, retryDelayMs: null },
    });
    expect(entry.label).toBe("Provider recovered (1/3 retry)");
  });

  it("reads a bare backslash path as a Windows program on a Windows host", () => {
    const entry = wire({
      type: "command_execution",
      status: "running",
      input: ".venv\\Scripts\\python.exe -m pytest",
    });
    expect(liveWorkEntryLabel(entry, undefined, true, true)).toBe("Running python.exe");
  });
});

describe("answered questions", () => {
  const attachment = { type: "file", id: "att-1", name: "notes.md" };
  const asked = {
    id: "q-item",
    type: "user_input_request",
    questions: [
      {
        id: "pick",
        header: "Pick",
        question: "Which one?",
        options: [{ label: "The blue one", value: "blue", description: "" }],
      },
      {
        id: "extras",
        header: "Extras",
        question: "Any extras?",
        options: [{ label: "Cheese", description: "" }],
        multiSelect: true,
        required: false,
      },
      { id: "why", header: "Why", question: "Why?", options: [] },
    ],
    questionAnswer: {
      requestId: "req-1",
      questionTextById: { pick: "Which one?", extras: "Any extras?", why: "Why?" },
      answers: {
        pick: "blue",
        extras: [],
        why: `Because\n\nAttached file "notes.md": "/data/attachments/att-1.md"`,
      },
      attachmentsByQuestionId: { why: [attachment] },
    },
  } as unknown as IWireTurnItem;

  it("show the questions, then the picked labels, empty answers and typed text without file paths", () => {
    expect(answeredQuestions(asked)).toEqual({
      Heading: "Which one? · Any extras? · Why?",
      Preview: "The blue one · None selected · Because",
      Entries: [
        { Id: "pick", Question: "Which one?", Text: "The blue one", Files: [] },
        { Id: "extras", Question: "Any extras?", Text: "None selected", Files: [] },
        { Id: "why", Question: "Why?", Text: "Because", Files: [attachment] },
      ],
    });
    expect(answeredQuestions({ ...asked, questionAnswer: undefined } as IWireTurnItem)).toBeNull();
  });
});
