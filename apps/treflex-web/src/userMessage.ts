import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import {
  linkPastedSecretReferences,
  pastedSecretReferenceFiles,
} from "@t3tools/client-runtime/secret-request";
import {
  resolveUserMessageDelivery,
  resolveUserMessagePresentation,
} from "@t3tools/client-runtime/user-message";
import {
  parseComposerContextHref,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { parseThreadLinkHref, threadLinkCandidates } from "@t3tools/shared/threadLinks";
import { unknownThreadLinkLabel } from "@t3tools/shared/threadLinksCopy";

import type { IWireProjection, IWireTurnItem } from "./Infrastructure/wire";

type IWireUserItem = Extract<IWireTurnItem, { type: "user_message" }>;
type IWireMessage = IWireProjection["messages"][number];

/**
 * A sent attachment of a type newer than this client reads as unavailable, as stock's
 * UnavailableUserMessageContextChip does: there is nothing to load or preview.
 */
export const sentAttachmentKind = (file: { type: string }): "image" | "file" | "unavailable" =>
  file.type === "image" || file.type === "file" ? file.type : "unavailable";

/** A sent turn item or a queued run's message. */
export type ISentMessage = Pick<
  IWireUserItem,
  | "text"
  | "createdBy"
  | "creationSource"
  | "scheduledTaskId"
  | "senderThreadId"
  | "linkedSender"
  | "context"
> & { id?: string };

export type IThreadTitle = (threadId: string) => string | undefined;

export interface IThreadTarget {
  Ref: ScopedThreadRef;
  Title: string;
  /** Only this client's environment can be opened; another machine's thread is shown, not linked. */
  Openable: boolean;
  /** For a thread of this environment the shell doesn't hold: the ids it may be, to ask the server for. */
  Lookup?: {
    ThreadIds: string[];
    /** What a link says when the server has none of them; null keeps the title. */
    Unknown: string | null;
  };
}

export interface IMessageFold {
  Kind: "agent" | "automation";
  Label: string;
  Summary: string;
  Sender: IThreadTarget | null;
}

export type IAttribution = "automation" | "agent" | "t3code" | "guest" | null;

export const fromItem = (item: IWireUserItem): ISentMessage => ({ ...item, id: item.messageId });

export const fromMessage = (message: IWireMessage): ISentMessage => message;

const presentation = (message: ISentMessage) =>
  resolveUserMessagePresentation({
    ...message,
    role: "user",
    scheduledTaskId: message.scheduledTaskId as never,
  });

export const attribution = (message: ISentMessage): IAttribution =>
  presentation(message).attribution;

/** The words people see: a guest's own text, without an automation's legacy prefix or a bootstrap prompt. */
export const displayText = (message: ISentMessage): string => presentation(message).text;

/** `displayText` as Markdown, where each saved key is a link that `sentSecret` resolves. */
export const displayMarkdown = (message: ISentMessage): string =>
  linkPastedSecretReferences(displayText(message)).text;

export function sentSecret(
  href: string,
  message: ISentMessage | null,
): { Name: string; Source: string } | null {
  const reference = parseComposerContextHref(href);
  if (reference?.kind !== "secret" || message === null) return null;
  const text = displayText(message);
  const secret = pastedSecretReferenceFiles(text)[Number(reference.contextId)];
  return secret === undefined
    ? null
    : { Name: secret.name, Source: text.slice(secret.start, secret.end) };
}

const firstLine = (text: string): string =>
  text
    .split(/\r?\n/)
    .find((line) => line.trim().length > 0)
    ?.trim() ?? "";

// Follows UserTimelineRow and AutomationMessageRow in apps/web/src/components/chat/TimelineUserMessageRow.tsx.
export function messageFold(
  message: ISentMessage,
  environmentId: string,
  title: IThreadTitle,
): IMessageFold | null {
  const shown = presentation(message);
  if (shown.attribution === "automation") {
    return {
      Kind: "automation",
      Label: "Automation",
      Summary: shown.text.trim().split(/\r?\n/, 1)[0] ?? "",
      Sender: null,
    };
  }
  if (shown.attribution !== "agent") return null;
  const sender = senderOf(message, environmentId, title);
  return {
    Kind: "agent",
    Label: sender?.Title || "Agent",
    Summary: composerFileLinksToPlainText(
      firstLine(replaceComposerContextReferences(shown.text, (reference) => reference.label)),
    ).trim(),
    Sender: sender,
  };
}

const lookupOf = (threadId: string, title: IThreadTitle): Pick<IThreadTarget, "Lookup"> =>
  title(threadId) === undefined ? { Lookup: { ThreadIds: [threadId], Unknown: null } } : {};

function senderOf(
  message: ISentMessage,
  environmentId: string,
  title: IThreadTitle,
): IThreadTarget | null {
  const linked = message.linkedSender;
  if (linked !== undefined) {
    const here = linked.environmentId === environmentId;
    return {
      Ref: { environmentId: linked.environmentId, threadId: linked.threadId } as ScopedThreadRef,
      Title: (here ? title(linked.threadId)?.trim() : undefined) || linked.title.trim(),
      Openable: here,
      ...(here ? lookupOf(linked.threadId, title) : {}),
    };
  }
  if (message.senderThreadId === undefined) return null;
  return {
    Ref: { environmentId, threadId: message.senderThreadId } as ScopedThreadRef,
    Title: title(message.senderThreadId)?.trim() ?? "",
    Openable: true,
    ...lookupOf(message.senderThreadId, title),
  };
}

export interface ISteerLabel {
  /** The steer marker; null on a message that isn't a steer. */
  Text: string | null;
  Problem: "Not sent" | "Cancelled" | null;
  Tip: string | null;
}

// Follows UserMessageDeliveryMarker in apps/web/src/components/chat/TimelineUserMessageRow.tsx.
export function steerLabel(
  inputIntent: IWireUserItem["inputIntent"] | undefined,
  status: IWireUserItem["status"] | undefined,
): ISteerLabel | null {
  const delivery = resolveUserMessageDelivery({
    intent: inputIntent,
    status,
    continuesSteer: false,
  });
  if (delivery === null) return null;
  const problem =
    delivery.state === "failed" ? "Not sent" : delivery.state === "cancelled" ? "Cancelled" : null;
  if (!delivery.isSteer) return { Text: null, Problem: problem, Tip: null };
  const unread = delivery.state === "unread";
  return {
    Text: unread ? "Steer · waiting to be read" : "Steer",
    Problem: problem,
    Tip: unread
      ? "Waiting for the agent to read this. It reads steers between steps, after a running command finishes."
      : delivery.state === "cancelled"
        ? "Stopped before the agent confirmed reading this. It may not have been delivered."
        : delivery.state === "failed"
          ? "Not sent"
          : inputIntent === "promoted_queued_to_steer"
            ? "Originally queued, then promoted to steer the active turn"
            : "Steered the active turn",
  };
}

export type ILinkTarget = IThreadTarget | { Unknown: string };

/** Origins whose thread routes open in the client: this page's own. */
export const appOrigins = (): string[] =>
  typeof location === "undefined" ? [] : [location.origin];

// Follows MarkdownThreadLink and threadLinkOrigins in
// apps/web/src/components/chat/MarkdownThreadLink.tsx.
export function threadLinkTarget(
  href: string,
  label: string | null,
  environmentId: string,
  title: IThreadTitle,
  origins: readonly string[] = appOrigins(),
): ILinkTarget | null {
  const link = parseThreadLinkHref(href, origins);
  if (link === null) return null;
  const candidates = threadLinkCandidates(link, environmentId as EnvironmentId);
  if (candidates[0]!.environmentId !== environmentId) {
    return { Unknown: label ?? unknownThreadLinkLabel(link, environmentId as EnvironmentId) };
  }
  for (const ref of candidates) {
    const known = title(ref.threadId);
    if (known !== undefined)
      return { Ref: ref, Title: known.trim() || label || "Thread", Openable: true };
  }
  return {
    Ref: candidates[0]!,
    Title: label ?? "Thread",
    Openable: true,
    Lookup: {
      ThreadIds: candidates.map((ref) => ref.threadId),
      Unknown: label ?? unknownThreadLinkLabel(link, environmentId as EnvironmentId),
    },
  };
}

/** A `t3-context://…/thread/…` chip resolves through the message's own context records. */
export function contextThreadTarget(
  href: string,
  message: Pick<ISentMessage, "context"> | null,
  environmentId: string,
  title: IThreadTitle,
): IThreadTarget | null {
  const reference = parseComposerContextHref(href);
  if (reference?.kind !== "thread") return null;
  const record = message?.context?.records.find(
    (held) => held.contextId === reference.contextId && held.kind === "thread",
  );
  if (record === undefined || !("threadId" in record)) return null;
  const here = record.environmentId === environmentId;
  return {
    Ref: {
      environmentId: record.environmentId,
      threadId: record.threadId as ThreadId,
    } as ScopedThreadRef,
    Title: (here ? title(record.threadId)?.trim() : undefined) || record.title,
    Openable: here,
    ...(here ? lookupOf(record.threadId, title) : {}),
  };
}
