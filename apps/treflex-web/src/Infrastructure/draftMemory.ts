import { defineEffect, type Effect, implementation } from "treflex";

import type { IAttachmentKind } from "../attachmentIntake";
import type { IDraftWorkspace } from "../draftWorkspace";
import type { IWireModelSelection, IWireRuntimeMode } from "./commandEffects";

export interface IStoredDraft {
  Text: string;
  NewThreadProjectId: string | null;
  ModelSelection: IWireModelSelection | null;
  /** The model a new thread started on, which nobody picked. */
  SeededModel?: IWireModelSelection;
  RuntimeMode: IWireRuntimeMode | null;
  /** Where a new thread will run. */
  Workspace?: Omit<IDraftWorkspace, "Head" | "FileMode">;
  QueuedEdits?: Record<string, IQueuedEdit>;
  UnansweredSend?: IHeldSend;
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
}

interface IStoredDraftEffect extends Effect {
  $Type: "storedDraft";
  ThreadId: string;
}

interface IStoredNewThreadEffect extends Effect {
  $Type: "storedNewThread";
  ProjectId: string;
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
export const storedNewThreadEffect = defineEffect<IStoredNewThreadEffect, string | null>(
  "storedNewThread",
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

export const storedNewThreadImpl = implementation(storedNewThreadEffect, (effect) => {
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key === null || !key.startsWith(TEXT_PREFIX)) continue;
    if (readJson<IStoredDraft>(key)?.NewThreadProjectId === effect.ProjectId) {
      return key.slice(TEXT_PREFIX.length);
    }
  }
  return null;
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

export const storedDraftFilesImpl = implementation(storedDraftFilesEffect, (effect) =>
  storedDraftFiles(effect.ThreadId),
);

export const storeDraftFilesImpl = implementation(storeDraftFilesEffect, (effect) =>
  write(FILES_PREFIX + effect.ThreadId, effect.Files.length === 0 ? null : effect.Files),
);
