import { defineEffect, type Effect, implementation } from "treflex";

import type { IAttachmentKind } from "../attachmentIntake";
import type { IContextRecord } from "../contextRecords";
import type { IDraftWorkspace } from "../draftWorkspace";
import type { IFilePlace, IQuestionDraft } from "../questions";
import type { IReplyRecord } from "../reply";
import type { IThreadGroup } from "../threadGroups";
import type { IWireModelSelection, IWireRuntimeMode } from "./commandEffects";

export interface IStoredDraft {
  Text: string;
  /** What the chips in `Text` stand for. */
  Contexts?: IContextRecord[];
  ReplyTo?: IReplyRecord;
  NewThreadProjectId: string | null;
  /** When the new thread was started; drafts kept before this was stored have none. */
  CreatedAt?: string;
  ModelSelection: IWireModelSelection | null;
  /** The model a new thread started on, which nobody picked. */
  SeededModel?: IWireModelSelection;
  RuntimeMode: IWireRuntimeMode | null;
  /** Where a new thread will run. */
  Workspace?: Omit<IDraftWorkspace, "Head" | "FileMode" | "TracksGit" | "BaseRef">;
  /** The thread group a new thread joins. */
  Group?: IThreadGroup;
  QueuedEdits?: Record<string, IQueuedEdit>;
  UnansweredSend?: IHeldSend;
  /** Answers begun for open questions, by request and then question. */
  QuestionAnswers?: Record<string, Record<string, IQuestionDraft>>;
  /** The question each request was on. */
  QuestionIndex?: Record<string, number>;
}

export interface ITurnIds {
  CommandId: string;
  MessageId: string;
}

/** A send the server hasn't answered, whose ids the same message sends under again. */
export interface IHeldSend extends ITurnIds {
  /** What was sent, so a changed message gets ids of its own. */
  Key: string;
  Text: string;
  FileIds: string[];
  /** The context id of the reply that went with it. */
  ReplyTo?: string;
  /** The send that starts a new thread, whose command id also stands for creating it. */
  Launch: boolean;
  /** The `/compact` sent before the message. */
  Compact: ITurnIds | null;
  /** The send starts a fresh session. */
  Fresh?: true;
}

/** A queued message being rewritten, and the text it had when the edit began or was last saved. */
export interface IQueuedEdit {
  Text: string;
  Original: string;
  /** Ids of the attachments the edit takes off the message. */
  Removed?: string[];
}

/** An image keeps its bytes, as stock's draft store does; a file keeps only its finished upload. */
export interface IStoredAttachment {
  Id: string;
  Kind: IAttachmentKind;
  Name: string;
  MimeType: string;
  SizeBytes: number;
  PastedText: boolean;
  DataUrl?: string;
  AttachmentId?: string;
  /** Set when it isn't attached to the message being written. */
  Place?: IFilePlace;
}

interface IStoredDraftEffect extends Effect {
  $Type: "storedDraft";
  ThreadId: string;
}

/** An unsent new thread, as far as a list of them shows it. */
export interface INewThreadDraft {
  ThreadId: string;
  ProjectId: string;
  CreatedAt: string | null;
  Text: string;
  /** How many files it holds. */
  Files: number;
  /** The thread group it joins once sent. */
  GroupId?: string;
}

interface IStoredNewThreadsEffect extends Effect {
  $Type: "storedNewThreads";
}

interface IStoreDraftEffect extends Effect {
  $Type: "storeDraft";
  ThreadId: string;
  Draft: IStoredDraft | null;
}

interface IStoredDraftFilesEffect extends Effect {
  $Type: "storedDraftFiles";
  ThreadId: string;
}

interface IStoreDraftFilesEffect extends Effect {
  $Type: "storeDraftFiles";
  ThreadId: string;
  Files: IStoredAttachment[];
}

// Named before the client became treflex; renaming them would drop every stored draft.
const TEXT_PREFIX = "reflex-web:draft:";
const FILES_PREFIX = "reflex-web:draft-files:";

export const storedDraftEffect = defineEffect<IStoredDraftEffect, IStoredDraft | null>(
  "storedDraft",
  { settles: "sync" },
);
export const storedNewThreadsEffect = defineEffect<IStoredNewThreadsEffect, INewThreadDraft[]>(
  "storedNewThreads",
  { settles: "sync" },
);
export const storeDraftEffect = defineEffect<IStoreDraftEffect, void>("storeDraft");
export const storedDraftFilesEffect = defineEffect<IStoredDraftFilesEffect, IStoredAttachment[]>(
  "storedDraftFiles",
  { settles: "sync" },
);
export const storeDraftFilesEffect = defineEffect<IStoreDraftFilesEffect, void>("storeDraftFiles");

function readJson<T>(key: string): T | null {
  try {
    const held = localStorage.getItem(key);
    return held === null ? null : (JSON.parse(held) as T);
  } catch {
    return null;
  }
}

function write(key: string, value: unknown | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A full store drops the write, as stock's draft store does; the draft stays on screen.
  }
}

export const storedDraftImpl = implementation(storedDraftEffect, (effect) =>
  readJson<IStoredDraft>(TEXT_PREFIX + effect.ThreadId),
);

export const storedNewThreadsImpl = implementation(storedNewThreadsEffect, () => {
  const found: INewThreadDraft[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key === null || !key.startsWith(TEXT_PREFIX)) continue;
    const held = readJson<IStoredDraft>(key);
    if (held?.NewThreadProjectId == null) continue;
    const threadId = key.slice(TEXT_PREFIX.length);
    found.push({
      ThreadId: threadId,
      ProjectId: held.NewThreadProjectId,
      CreatedAt: held.CreatedAt ?? null,
      Text: held.Text,
      Files: storedDraftFiles(threadId).length,
      ...(held.Group === undefined ? {} : { GroupId: held.Group.id }),
    });
  }
  return found;
});

export const storeDraftImpl = implementation(storeDraftEffect, (effect) =>
  write(TEXT_PREFIX + effect.ThreadId, effect.Draft),
);

/** Read by the files resource too, which holds the same files under the same ids. */
export function storedDraftFiles(threadId: string): IStoredAttachment[] {
  const files = readJson<Array<Omit<IStoredAttachment, "Id"> & { Id?: string }>>(
    FILES_PREFIX + threadId,
  );
  // Entries kept before attachments had stored ids.
  return (files ?? []).map((file, index) => ({ ...file, Id: file.Id ?? `stored-${index}` }));
}

/** The files of every draft this browser keeps, other tabs' included. */
export function everyDraftsFiles(): IStoredAttachment[] {
  const files: IStoredAttachment[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(FILES_PREFIX))
      files.push(...storedDraftFiles(key.slice(FILES_PREFIX.length)));
  }
  return files;
}

export const storedDraftFilesImpl = implementation(storedDraftFilesEffect, (effect) =>
  storedDraftFiles(effect.ThreadId),
);

export const storeDraftFilesImpl = implementation(storeDraftFilesEffect, (effect) =>
  write(FILES_PREFIX + effect.ThreadId, effect.Files.length === 0 ? null : effect.Files),
);
