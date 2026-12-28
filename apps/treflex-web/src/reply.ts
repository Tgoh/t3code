import type { ResponseContextRecord } from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import type { IContextRecord } from "./contextRecords";
import { type IOpenThread, timelineItem } from "./OpenThread";
import { notifiedChildThreadId } from "./subagents";

/** The response a draft replies to. */
export type IReplyRecord = IContextRecord & ResponseContextRecord;

const LABEL_LENGTH = 64;
const MAX_SUBAGENTS = 20;

interface ISubagentThread {
  threadId: string;
  environmentId?: string;
  title: string;
}

// Follows readResponseSubagents in apps/web/src/state/entities.ts.
/**
 * The subagents a response reported on, which the messages and notices just before it name.
 * `titleOf` gives the title of a thread this client lists.
 */
export function responseSubagents(
  thread: IOpenThread,
  rowId: string,
  titleOf: (threadId: string) => string | undefined,
): ISubagentThread[] {
  const { Timeline } = thread;
  const inputAt = (at: number) => {
    const item = timelineItem(thread, Timeline[at]!);
    return item?.type === "user_message" || item?.type === "notification" ? item : undefined;
  };
  let index = Timeline.indexOf(rowId) - 1;
  while (index >= 0 && inputAt(index) === undefined) index -= 1;
  if (index < 0) return [];

  type IChild = Omit<ISubagentThread, "title"> & { title: string | null | undefined };
  const byTask = new Map<string, IChild>();
  const local = new Map<string, IChild>();
  const remember = (
    taskId: string,
    childThreadId: string | null,
    remote: { threadId: string; environmentId: string; title?: string | undefined } | undefined,
    title: string | null | undefined,
  ) => {
    if (childThreadId !== null) {
      const child = { threadId: childThreadId, title };
      byTask.set(taskId, child);
      local.set(childThreadId, child);
    } else if (remote !== undefined) {
      const { threadId, environmentId } = remote;
      byTask.set(taskId, { threadId, environmentId, title: title ?? remote.title });
    }
  };
  for (const id of Timeline) {
    const item = timelineItem(thread, id);
    if (item?.type === "subagent")
      remember(item.subagentId, item.childThreadId, item.remoteChild, null);
  }
  for (const agent of Object.values(thread.Subagents))
    remember(agent.id, agent.childThreadId, agent.remoteChild, agent.title);

  const found = new Map<string, IChild>();
  const add = (child: IChild | undefined) => {
    if (child !== undefined) found.set(`${child.environmentId ?? ""}:${child.threadId}`, child);
  };
  for (let item = inputAt(index); item !== undefined; item = inputAt(index)) {
    if (item.type === "notification") {
      const threadId = notifiedChildThreadId(item);
      if (threadId !== null) add(local.get(threadId) ?? { threadId, title: null });
      for (const taskId of "taskIds" in item.source ? (item.source.taskIds ?? []) : [])
        add(byTask.get(taskId));
    } else {
      for (const taskId of thread.Messages[item.messageId]?.delegatedCompletion?.taskIds ?? [])
        add(byTask.get(taskId));
      // A sender counts only as this thread's subagent: a child's first message is its parent's.
      if (item.senderThreadId !== undefined) add(local.get(item.senderThreadId));
    }
    index -= 1;
    if (index < 0) break;
  }
  return [...found.values()].map(({ title, ...child }) => ({
    ...child,
    title: title?.trim() || titleOf(child.threadId)?.trim() || "Agent",
  }));
}

function responseLabel(text: string): string {
  const last = text.charCodeAt(LABEL_LENGTH - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? LABEL_LENGTH - 1 : LABEL_LENGTH;
  return sanitizeComposerContextLabel(text.slice(0, end), "response");
}

// Follows responseContextRecord in apps/web/src/lib/composerContextRecords.ts.
/** One record per response, so replying to it again reuses its reference. */
export function replyRecord(input: {
  EnvironmentId: string;
  ThreadId: string;
  MessageId: string;
  ItemId: string;
  Opening: Pick<ResponseContextRecord["citation"], "text" | "start" | "end" | "prefix" | "suffix">;
  Subagents: ISubagentThread[];
}): IReplyRecord {
  return {
    version: 1,
    kind: "response",
    contextId: toKindScopedComposerContextId("response", input.MessageId),
    label: responseLabel(input.Opening.text),
    citation: {
      version: 1,
      environmentId: input.EnvironmentId,
      threadId: input.ThreadId,
      messageId: input.MessageId,
      ...input.Opening,
    },
    itemId: input.ItemId,
    ...(input.Subagents.length === 0
      ? {}
      : {
          subagents: input.Subagents.slice(0, MAX_SUBAGENTS).map((agent) => ({
            ...agent,
            title: sanitizeComposerContextLabel(agent.title, "response"),
          })),
        }),
  } as IReplyRecord;
}

// Follows withReplyReference in apps/web/src/components/chat/useComposerSend.ts.
/** What is sent: the reply's reference first, unless the text has it. */
export function withReply(text: string, reply: IReplyRecord | undefined): string {
  if (reply === undefined) return text;
  const named = collectComposerContextReferences(text).some(
    ({ contextId }) => contextId === reply.contextId,
  );
  return named ? text : `${formatComposerContextReference(reply)} ${text}`;
}
