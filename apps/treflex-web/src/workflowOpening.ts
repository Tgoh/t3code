import {
  resolveWorkflowOpening,
  type WorkflowOpening,
  workflowOpeningParentThreadId,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { isProviderNativeSubagentThread } from "@t3tools/contracts";

import { decoded } from "./lineage";
import type { IOpenThread } from "./OpenThread";

type IScripted = Pick<IOpenThread, "Thread" | "Messages">;

/** The thread that started this one's workflow, or null when it doesn't open with a workflow's script. */
export function workflowParentId({ Thread, Messages }: IScripted): string | null {
  if (Thread === null || !isProviderNativeSubagentThread(Thread)) return null;
  return workflowOpeningParentThreadId({
    thread: Thread,
    messages: Object.values(Messages),
  } as never);
}

// Follows workflowOpening in apps/web/src/components/ChatView.tsx.
/** What stands in place of a workflow's script. `parent` is undefined until its thread is read. */
export function workflowOpening(
  thread: IScripted,
  parent: Pick<IOpenThread, "Thread" | "Subagents"> | undefined,
): WorkflowOpening | null {
  if (workflowParentId(thread) === null) return null;
  return resolveWorkflowOpening({
    thread: thread.Thread,
    messages: Object.values(thread.Messages),
    parentSubagents:
      parent === undefined || parent.Thread === null
        ? null
        : Object.values(parent.Subagents).map(decoded),
  } as never);
}

/** The script as a code block, fenced so that no run of backticks inside it can end it. */
export function scriptMarkdown(script: string): string {
  const longestRun = Math.max(2, ...(script.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestRun + 1);
  return `${fence}javascript\n${script.trimEnd()}\n${fence}`;
}
