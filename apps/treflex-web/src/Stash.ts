import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import { graphemePrefix } from "@t3tools/shared/graphemes";
import {
  action,
  type ActionGenerator,
  generateGuid,
  handOff,
  inFlight,
  isEnded,
  named,
  open,
  type OpenGenerator,
  openResource,
  resource,
  type ResourceDeliveryOf,
} from "treflex";

import { namedText } from "./chipDocument";
import { type IContextRecord, keepRecords, referencedRecords } from "./contextRecords";
import type { IEnvironment } from "./Environment";
import type { IStashFiles, IUnstashedFiles } from "./Infrastructure/composerFiles";
import type { IStoredAttachment } from "./Infrastructure/draftMemory";
import { clockNowEffect } from "./Infrastructure/preferences";
import {
  addToStashEffect,
  type IStashEntry,
  MAX_STASH_ENTRIES,
  storedStashEffect,
  takeFromStashEffect,
} from "./Infrastructure/stashMemory";
import { toast } from "./Infrastructure/toasts";
import type { IReplyRecord } from "./reply";
import {
  cancelHeldSend,
  dropOldRecords,
  editFromHere,
  type IThreadSession,
  send,
  storeDraft,
  storeFiles,
  waitsForFile,
} from "./ThreadSession";

declare module "treflex" {
  interface ResourceRegistry {
    "Device/Stash": { type: "stashChanges" };
  }
}

const SNIPPET_LENGTH = 90;

/** Reads the stash, and opens what reports another tab's changes to it. */
export function* followStash(draft: IEnvironment): ActionGenerator {
  yield* readStash(draft);
  yield* openResource(draft, "Device/Stash", { type: "stashChanges", action: Stash });
}

function* readStash(draft: IEnvironment): ActionGenerator {
  draft.Local.Stash = yield* storedStashEffect();
}

const REFUSED: Record<NonNullable<IStashFiles["Refused"]>, string> = {
  preparing: "Stash again once the images finish preparing",
  uploading: "Wait for file uploads before stashing this message",
  failed: "Retry or remove failed file uploads before stashing this message",
};

const busy = function* (session: IThreadSession): ActionGenerator<boolean> {
  return (yield* inFlight(send, session)) || (yield* inFlight(editFromHere, session));
};

export function* keepInStash(
  draft: IEnvironment,
  text: string,
  records: ReadonlyArray<IContextRecord>,
  files: Extract<IStashFiles, { Refused: null }>,
  reply?: IReplyRecord,
): ActionGenerator<"kept" | "full" | "rejected"> {
  const contexts = referencedRecords(text, records);
  const outcome = yield* addToStashEffect({
    Entry: {
      Id: yield* generateGuid(),
      CreatedAt: new Date(yield* clockNowEffect()).toISOString(),
      Text: text,
      ...(contexts.length === 0 ? {} : { Contexts: contexts }),
      ...(reply === undefined ? {} : { ReplyTo: reply }),
      EnvironmentId: draft.EnvironmentId,
      Files: files.Files,
      Oversized: files.Oversized,
      Unreadable: files.Unreadable,
    },
  });
  if (outcome === "kept") yield* readStash(draft);
  return outcome;
}

// Follows stashCurrentPrompt in apps/web/src/components/chat/useComposerStash.ts, except that the
// images are ready before anything is written, so an entry is never half saved.
/** Moves a thread's unsent message into the stash. */
export const stashDraft = action(
  function* stashDraft(draft: IEnvironment, threadId: string): OpenGenerator {
    const session = draft.Local.ThreadSessions[threadId];
    if (session === undefined || (yield* busy(session)) || (yield* waitsForFile(session))) return;
    const text = session.Draft;
    const ids = session.Attachments.map((file) => file.Id);
    const pictures = session.Attachments.filter((file) => file.Kind === "image").map(
      (file) => file.Id,
    );
    const files = yield* open(resource(session, "Composer/Files").stash(ids));
    if (files === undefined || (yield* busy(session))) return;
    if (files.Refused !== null) {
      yield* toast({ Kind: "info", Title: REFUSED[files.Refused] });
      return;
    }
    if (!/\S/.test(text) && ids.length === 0) return;
    const reply =
      session.ReplyTo === undefined
        ? undefined
        : (JSON.parse(JSON.stringify(session.ReplyTo)) as IReplyRecord);
    const outcome = yield* keepInStash(draft, text, session.Contexts, files, reply);
    if (outcome === "full") {
      yield* toast({
        Kind: "warning",
        Title: "Stash is full",
        Description: `The stash holds ${MAX_STASH_ENTRIES} messages. Restore or delete one to make room; the composer was left as it is.`,
      });
      return;
    }
    if (outcome === "rejected") {
      yield* toast({
        Kind: "error",
        Title: "Could not stash this message",
        Description:
          "Browser storage rejected it, so the composer was left as it is. Free up site data and try again.",
      });
      return;
    }
    if (session.Draft === text) session.Draft = "";
    if (session.ReplyTo?.contextId === reply?.contextId) delete session.ReplyTo;
    dropOldRecords(session, text);
    session.Attachments = session.Attachments.filter((file) => !ids.includes(file.Id));
    delete session.AttachmentError;
    delete session.SendError;
    delete session.UnansweredSend;
    // The entry has the pictures' bytes, but only names the other files' uploads.
    const held = resource(session, "Composer/Files");
    for (const id of pictures) yield* held.remove(id);
    yield* held.forget(ids.filter((id) => !pictures.includes(id)));
    yield* storeDraft(session);
    yield* handOff(storeFiles(session));
  },
  { whileRunning: "ignore" },
);

function missing(entry: IStashEntry, files: IUnstashedFiles): string[] {
  const names = (held: readonly string[]) => held.join(", ");
  const unreadable = [...entry.Unreadable, ...files.Unreadable];
  return [
    ...(entry.Oversized.length > 0
      ? [`${names(entry.Oversized)} exceeded the stash size limit when this message was saved.`]
      : []),
    ...(unreadable.length > 0 ? [`${names(unreadable)} could not be read.`] : []),
    ...(files.Skipped.length > 0
      ? [
          `${names(files.Skipped)} could not be restored: the composer is at its ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS}-attachment limit.`,
        ]
      : []),
    ...(files.Expired.length > 0
      ? [
          `${names(files.Expired)}: stashed files are kept for 24 hours and this upload expired. Attach the file again.`,
        ]
      : []),
  ];
}

// Follows restoreStashEntry in apps/web/src/components/chat/useComposerStash.ts.
/** Moves a stash entry into a thread's message box, after anything already there. */
export const restoreStash = action(
  function* restoreStash(draft: IEnvironment, threadId: string, entryId: string): OpenGenerator {
    const session = draft.Local.ThreadSessions[threadId];
    yield* readStash(draft);
    const shown = draft.Local.Stash.find((entry) => entry.Id === entryId);
    if (session === undefined || shown === undefined) return;
    const stored = JSON.parse(JSON.stringify(shown.Files)) as IStoredAttachment[];
    if (
      shown.EnvironmentId !== draft.EnvironmentId &&
      stored.some((file) => file.AttachmentId !== undefined)
    ) {
      yield* toast({
        Kind: "error",
        Title: "Stashed files belong to another environment",
        Description: "Restore this message in the environment that received its files.",
      });
      return;
    }
    // The entry leaves the stash only after this, so closing the page here loses nothing.
    const files: IUnstashedFiles | undefined =
      stored.length === 0
        ? { Picked: [], Expired: [], Unreadable: [], Skipped: [] }
        : yield* open(
            resource(session, "Composer/Files").unstash(stored, session.Attachments.length),
          );
    if (files === undefined) return;
    const entry = yield* takeFromStashEffect({ Id: entryId });
    yield* readStash(draft);
    if (entry === null) {
      yield* resource(session, "Composer/Files").forget(files.Picked.map((file) => file.Id));
      return;
    }
    const current = session.Draft;
    if (entry.Text !== "")
      session.Draft = /\S/.test(current) ? `${current.trimEnd()}\n\n${entry.Text}` : entry.Text;
    keepRecords(session.Contexts, entry.Contexts ?? []);
    const cited = entry.ReplyTo?.citation;
    if (cited?.threadId === threadId && cited.environmentId === draft.EnvironmentId)
      session.ReplyTo ??= entry.ReplyTo!;
    session.Attachments.push(...files.Picked);
    yield* cancelHeldSend(session);
    yield* storeDraft(session);
    if (files.Picked.length > 0) yield* handOff(storeFiles(session));
    const reasons = missing(entry, files);
    if (reasons.length > 0)
      yield* toast({
        Kind: "warning",
        Title: "Some attachments were not restored",
        Description: reasons.join(" "),
      });
  },
  { whileRunning: "ignore" },
);

export const deleteStash = action(function* deleteStash(
  draft: IEnvironment,
  entryId: string,
): ActionGenerator {
  yield* takeFromStashEffect({ Id: entryId });
  yield* readStash(draft);
});

export const Stash = action(function* Stash(
  draft: IEnvironment,
  message: ResourceDeliveryOf<"Device/Stash">,
): ActionGenerator {
  if (isEnded(message)) return;
  draft.Local.Stash = message.Entries;
});

named("Device", { Stash });

const counted = (count: number, noun: string) => `(${count} ${noun}${count === 1 ? "" : "s"})`;

export const missingImages = (entry: IStashEntry) =>
  entry.Oversized.length + entry.Unreadable.length;

// Follows stashEntrySnippet in apps/web/src/components/chat/ComposerStashMenu.tsx.
/** An entry on one line: its text, or what it holds when it has none. */
export function stashSnippet(entry: IStashEntry): string {
  const text = namedText(entry.Text).replace(/\s+/g, " ");
  if (text.length > SNIPPET_LENGTH) return `${graphemePrefix(text, SNIPPET_LENGTH).trimEnd()}…`;
  if (text !== "") return text;
  const files = entry.Files.filter((file) => file.Kind === "file").length;
  const images = entry.Files.length - files + missingImages(entry);
  if (files > 0 && images > 0) return counted(files + images, "attachment");
  return files > 0 ? counted(files, "file") : counted(images, "image");
}
