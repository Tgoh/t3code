import { describe, expect, it } from "vite-plus/test";

import { toolGroupAction } from "@t3tools/client-runtime/work-log/presentation";
import { formatSearchToolLabel } from "@t3tools/shared/toolActivity";

import type { IWireTurnItem } from "./Infrastructure/wire";
import {
  formatWorkspaceRelativePath,
  type IWorkLogEntry,
  liveWorkEntryLabel,
  workEntryDisplayLabel,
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
