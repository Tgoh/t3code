import {
  EnvironmentRegistry,
  type EnvironmentSupervisor,
} from "@t3tools/client-runtime/connection";
import { request } from "@t3tools/client-runtime/rpc";
import { isAssetAttachmentNotFoundFailure } from "@t3tools/client-runtime/state/attachments";
import {
  type AttachmentCreateUploadUrlInput,
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { ResourceImplementation } from "treflex";

import {
  attachmentKey,
  type IAdmittedFile,
  type IAttachmentKind,
  isHeicFile,
  recordingSeconds,
} from "../attachmentIntake";
import { errorText } from "../errorText";
import { type IFilePlace, samePlace } from "../questions";
import type { IWireAttachment } from "./commandEffects";
import { type IStoredAttachment, storedDraftFiles } from "./draftMemory";
import { connectionRuntime } from "./connection";
import { prepareImageForAttachment } from "./imagePreparation";
import { storedResizeImages } from "./preferences";
import { randomId } from "./randomId";
import { serverFailure, serverFetch, settle } from "./serverError";
import { voiceRecordings } from "./voiceRecordings";

export interface IPickedFile {
  Id: string;
  Kind: IAttachmentKind;
  Name: string;
  MimeType: string;
  SizeBytes: number;
  PastedText: boolean;
  /** Set when it isn't attached to the message being written. */
  Place?: IFilePlace;
}

export type IFileStatus =
  | { Phase: "uploading"; Progress: number }
  | { Phase: "failed"; Error: string };

export interface IComposerFilesView {
  Preparing: Array<{ Id: string; Name: string; Place?: IFilePlace }>;
  Status: Record<string, IFileStatus>;
  /**
   * URLs of the images and recordings held, by file id; they don't outlive this instance. A
   * preparing image has its source's.
   */
  Previews: Record<string, string>;
  /** The server's id of each file it has, by file id. */
  Uploaded: Record<string, string>;
}

/** The files as the stash keeps them, or why they can't go there yet. */
export type IStashFiles =
  | { Refused: "preparing" | "uploading" | "failed" }
  | {
      Refused: null;
      Files: IStoredAttachment[];
      /** Names of images the stash has no room for. */
      Oversized: string[];
      Unreadable: string[];
    };

export interface IUnstashedFiles {
  Picked: IPickedFile[];
  /** Names of files whose upload the server no longer has. */
  Expired: string[];
  Unreadable: string[];
  /** Names of files over the attachment limit. */
  Skipped: string[];
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    composerFiles: {
      params: { EnvironmentId: string; ThreadId: string };
      value: IComposerFilesView;
      /** The kept files an open couldn't hold again. */
      message: { Lost: string[] };
      methods: {
        upload(id: string): IWireAttachment;
        retry(id: string): void;
        /** Answers the id the server had it under, if it was uploaded. */
        remove(id: string): string | null;
        forget(ids: string[]): void;
        stored(ids: string[]): IStoredAttachment[];
        recall(attachments: IWireAttachment[]): IPickedFile[];
        stash(ids: string[]): IStashFiles;
        /** Holds stashed files again, up to the attachment limit less the `reserved` ones. */
        unstash(files: IStoredAttachment[], reserved: number): IUnstashedFiles;
        /** Gives a place's files, those still preparing included, to the message. */
        setAside(place: IFilePlace): void;
      };
      /** One supply's files all go to the same place. */
      supply: ReadonlyArray<IAdmittedFile>;
      /** `Preparing` counts the message's images that other supplies are still preparing. */
      supplyResponse: { Picked: IPickedFile[]; Error: string | null; Preparing: number };
    };
  }
}

interface IHeldFile {
  Id: string;
  Kind: IAttachmentKind;
  File: File | null;
  PastedText: boolean;
  Name: string;
  MimeType: string;
  SizeBytes: number;
  PreviewUrl: string | null;
  DataUrl: string | null;
  Abort: AbortController;
  Minted: string | null;
  Upload: Promise<string>;
  Keys: string[];
  Status: IFileStatus | null;
  ShowProgress: boolean;
  Place?: IFilePlace;
}

const MAX_UPLOADS = 3;
const UPLOAD_STALL_TIMEOUT_MS = 5 * 60_000;
const PROGRESS_DELAY_MS = 150;
const PROGRESS_STEPS = 20;
// MAX_COMPRESSIBLE_SOURCE_BYTES in apps/web/src/lib/imageCompression.ts.
const MAX_SHOWN_SOURCE_BYTES = 50 * 1024 * 1024;
// MAX_STASH_IMAGE_DATA_URL_CHARS in apps/web/src/lib/imageCompression.ts, as bytes before base64.
const MAX_STASH_IMAGE_BYTES = (1_300_000 / 4) * 3;
// MAX_STASH_ENTRY_ATTACHMENT_CHARS in apps/web/src/promptStashStore.ts.
const MAX_STASH_ENTRY_CHARS = 2_700_000;

const readDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read the image."));
    reader.readAsDataURL(file);
  });

async function fileOfDataUrl(dataUrl: string, name: string, mimeType: string) {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: mimeType });
}

// Follows ComposerImageThumbnail in apps/web/src/components/chat/ComposerImageThumbnail.tsx.
/** A source the browser can draw as it is, and small enough to decode for a tile. */
const showsSource = (file: File) => file.size <= MAX_SHOWN_SOURCE_BYTES && !isHeicFile(file);

const nameOr = (name: string, fallback: string) => (name.trim() ? name : fallback);

/** One made here, whose bytes the browser keeps by name. A phone's "Voice 1.wav" isn't unique. */
const isKeptRecording = (file: { Name: string; MimeType: string; SizeBytes: number }) =>
  file.Name.startsWith("recording-") && recordingSeconds(file) !== null;

/** Follows composerFilesHaveSameBytes in apps/web/src/components/chat/composerAttachmentFiles.ts. */
async function sameBytes(left: File, right: File): Promise<boolean> {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  // In chunks, so comparing a large repeat never blocks the page or holds both files in memory.
  const chunkBytes = 4 * 1024 * 1024;
  for (let start = 0; start < left.size; start += chunkBytes) {
    const [leftBytes, rightBytes] = await Promise.all(
      [left, right].map((file) => file.slice(start, start + chunkBytes).arrayBuffer()),
    ).then(
      (buffers) => buffers.map((buffer) => new Uint8Array(buffer)),
      () => [null, null],
    );
    if (!leftBytes || !rightBytes) return false;
    for (let index = 0; index < leftBytes.length; index++) {
      if (leftBytes[index] !== rightBytes[index]) return false;
    }
  }
  return true;
}

async function keyOf(kind: IAttachmentKind, file: File): Promise<string> {
  if (kind !== "image") return attachmentKey(kind, file);
  const bytes = await file.arrayBuffer().catch(() => null);
  return attachmentKey(kind, file, bytes === null ? undefined : new Uint8Array(bytes));
}

// Follows uploadBytes in apps/web/src/lib/attachmentUploadQueue.ts; fetch reports no upload progress.
function postFile(
  url: string,
  file: File,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
): Promise<void> {
  const xhr = new XMLHttpRequest();
  return new Promise<void>((resolve, reject) => {
    xhr.open("POST", url, true);
    xhr.timeout = UPLOAD_STALL_TIMEOUT_MS;
    xhr.setRequestHeader("Content-Type", file.type);
    const startedAt = performance.now();
    xhr.upload.addEventListener("progress", (event) => {
      // `timeout` counts from the start of the request, so each progress event moves it on.
      xhr.timeout = Math.ceil(performance.now() - startedAt) + UPLOAD_STALL_TIMEOUT_MS;
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(serverFailure(`Upload rejected (${xhr.status}).`));
    });
    xhr.addEventListener("error", () => reject(serverFailure("Upload failed.")));
    xhr.addEventListener("timeout", () => reject(serverFailure("Upload timed out.")));
    xhr.addEventListener("abort", () => reject(signal.reason));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export const composerFiles: ResourceImplementation<"composerFiles"> = (params, r) => {
  const environmentId = EnvironmentId.make(params.EnvironmentId);
  const held = new Map<string, IHeldFile>();
  const preparing = new Map<
    string,
    { Name: string; Url: string | null; Prepared: boolean; Place?: IFilePlace }
  >();
  const endPreparing = (id: string): boolean => {
    const url = preparing.get(id)?.Url;
    if (url != null) URL.revokeObjectURL(url);
    return preparing.delete(id);
  };
  const preparingForMessage = () =>
    Array.from(preparing.values()).filter((image) => !image.Prepared && image.Place === undefined)
      .length;
  let active = 0;
  const waiting: Array<() => void> = [];
  const rpc = <A, E>(effect: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>) =>
    settle(
      connectionRuntime.runPromiseExit(
        EnvironmentRegistry.EnvironmentRegistry.pipe(
          Effect.flatMap((registry) => registry.run(environmentId, effect)),
        ),
      ),
    );
  const deleteUpload = (attachmentId: string) =>
    void rpc(request(WS_METHODS.attachmentsDelete, { attachmentId })).catch(() => undefined);

  const show = () => {
    if (r.signal.aborted) return;
    const status: Record<string, IFileStatus> = {};
    const previews: Record<string, string> = {};
    const uploaded: Record<string, string> = {};
    for (const [id, image] of preparing) if (image.Url !== null) previews[id] = image.Url;
    for (const [id, entry] of held) {
      if (entry.PreviewUrl !== null) previews[id] = entry.PreviewUrl;
      if (entry.Minted !== null && entry.Status === null) uploaded[id] = entry.Minted;
      if (entry.Status === null) continue;
      if (entry.Status.Phase === "uploading" && !entry.ShowProgress) continue;
      status[id] = entry.Status;
    }
    r.expose({
      Preparing: Array.from(preparing, ([Id, { Name, Place }]) =>
        Place === undefined ? { Id, Name } : { Id, Name, Place },
      ),
      Status: status,
      Previews: previews,
      Uploaded: uploaded,
    });
  };
  show();

  const isHeld = (keys: ReadonlyArray<string>, place?: IFilePlace) => {
    for (const entry of held.values()) {
      if (!samePlace(entry.Place, place)) continue;
      if (entry.Keys.some((key) => keys.includes(key))) return true;
    }
    return false;
  };

  // A file kept from before a reload has no bytes to compare, so it never counts as a repeat.
  const isHeldFile = async (key: string, file: File, place?: IFilePlace) => {
    const matches = Array.from(held.values()).filter(
      (entry) => samePlace(entry.Place, place) && entry.Keys.includes(key) && entry.File !== null,
    );
    for (const entry of matches) if (await sameBytes(entry.File!, file)) return true;
    return false;
  };

  const transfer = async (entry: IHeldFile, file: File): Promise<string> => {
    if (active >= MAX_UPLOADS) await new Promise<void>((resolve) => waiting.push(resolve));
    active += 1;
    try {
      entry.Abort.signal.throwIfAborted();
      const name = entry.Name;
      const input: AttachmentCreateUploadUrlInput =
        entry.Kind === "file"
          ? { type: "file", name, mimeType: file.type, sizeBytes: file.size }
          : {
              name,
              mimeType: file.type as (typeof PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES)[number],
              sizeBytes: file.size,
            };
      const minted = await rpc(request(WS_METHODS.attachmentsCreateUploadUrl, input));
      if (entry.Abort.signal.aborted) {
        deleteUpload(minted.attachmentId);
        entry.Abort.signal.throwIfAborted();
      }
      entry.Minted = minted.attachmentId;
      let step = 0;
      await postFile(minted.relativeUrl, file, entry.Abort.signal, (progress) => {
        const next = Math.floor(progress * PROGRESS_STEPS);
        if (next === step || entry.Abort.signal.aborted) return;
        step = next;
        entry.Status = { Phase: "uploading", Progress: progress };
        if (entry.ShowProgress) show();
      });
      return minted.attachmentId;
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };

  const startUpload = (entry: IHeldFile) => {
    const file = entry.File;
    if (file === null) throw serverFailure(`Attach ${entry.Name} again.`);
    if (entry.Minted !== null) deleteUpload(entry.Minted);
    entry.Minted = null;
    entry.Status = { Phase: "uploading", Progress: 0 };
    entry.ShowProgress = false;
    const reveal = setTimeout(() => {
      entry.ShowProgress = true;
      show();
    }, PROGRESS_DELAY_MS);
    const upload = transfer(entry, file);
    entry.Upload = upload;
    upload.then(
      () => {
        clearTimeout(reveal);
        if (entry.Upload !== upload) return;
        entry.Status = null;
        show();
      },
      (error: unknown) => {
        clearTimeout(reveal);
        if (entry.Upload !== upload || entry.Abort.signal.aborted) return;
        entry.Status = { Phase: "failed", Error: errorText(error) };
        show();
      },
    );
  };

  const pickedOf = (entry: IHeldFile): IPickedFile => ({
    Id: entry.Id,
    Kind: entry.Kind,
    Name: entry.Name,
    MimeType: entry.MimeType,
    SizeBytes: entry.SizeBytes,
    PastedText: entry.PastedText,
    ...(entry.Place === undefined ? {} : { Place: entry.Place }),
  });
  const hold = (entry: IHeldFile): IPickedFile => {
    held.set(entry.Id, entry);
    return pickedOf(entry);
  };

  const heldFile = (
    kind: IAttachmentKind,
    file: File | null,
    described: Pick<IHeldFile, "Name" | "MimeType" | "SizeBytes" | "PastedText" | "Place">,
    keys: string[],
    id: string = randomId(),
  ): IHeldFile => ({
    ...described,
    Id: id,
    Kind: kind,
    File: file,
    PreviewUrl:
      file !== null && (kind === "image" || recordingSeconds(described) !== null)
        ? URL.createObjectURL(file)
        : null,
    DataUrl: null,
    Abort: new AbortController(),
    Minted: null,
    Upload: Promise.resolve(""),
    Keys: keys,
    Status: null,
    ShowProgress: false,
  });

  const storedOf = async (entry: IHeldFile): Promise<IStoredAttachment | null> => {
    const described = pickedOf(entry);
    try {
      if (entry.Kind === "image" && entry.File !== null) {
        entry.DataUrl ??= await readDataUrl(entry.File);
        return { ...described, DataUrl: entry.DataUrl };
      }
      return { ...described, AttachmentId: await entry.Upload };
    } catch {
      return isKeptRecording(entry) ? described : null;
    }
  };

  /** Opens before the connection is up, so the send starts the upload. */
  const leaveUploadToSend = (entry: IHeldFile) => {
    entry.Upload = Promise.reject(serverFailure("Not uploaded yet."));
    entry.Upload.catch(() => undefined);
  };

  const restoreOne = async (stored: IStoredAttachment): Promise<IHeldFile | null> => {
    if (stored.DataUrl !== undefined) {
      const file = await fileOfDataUrl(stored.DataUrl, stored.Name, stored.MimeType).catch(
        () => null,
      );
      if (file === null) return null;
      const keys = [await keyOf(stored.Kind, file)];
      const entry = heldFile(stored.Kind, file, stored, keys, stored.Id);
      entry.DataUrl = stored.DataUrl;
      leaveUploadToSend(entry);
      return entry;
    }
    const recording = isKeptRecording(stored)
      ? await voiceRecordings.read({ name: stored.Name, sizeBytes: stored.SizeBytes })
      : null;
    if (stored.AttachmentId === undefined && recording === null) return null;
    const key = attachmentKey(stored.Kind, {
      name: stored.Name,
      type: stored.MimeType,
      size: stored.SizeBytes,
    });
    const entry = heldFile(stored.Kind, recording, stored, [key], stored.Id);
    if (stored.AttachmentId === undefined) {
      leaveUploadToSend(entry);
      return entry;
    }
    entry.Minted = stored.AttachmentId;
    entry.Upload = Promise.resolve(stored.AttachmentId);
    return entry;
  };

  // Follows prepareRevertedMessageAttachments in apps/web/src/components/ChatView.logic.ts.
  const download = async (attachment: IWireAttachment): Promise<IHeldFile> => {
    if (attachment.type !== "image" && attachment.type !== "file") {
      throw serverFailure("This message has an attachment that cannot be restored.");
    }
    const { relativeUrl } = await rpc(
      request(WS_METHODS.assetsCreateUrl, {
        resource: {
          _tag: "attachment",
          attachmentId: attachment.id,
          fileName: attachment.name,
          mimeType: attachment.mimeType,
        },
      }),
    );
    const response = await serverFetch(relativeUrl, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw serverFailure(`Could not restore attachment: ${attachment.name}`);
    const file = new File([await response.blob()], attachment.name, {
      type: attachment.mimeType,
    });
    const pastedText =
      "source" in attachment &&
      attachment.source !== undefined &&
      "_tag" in attachment.source &&
      attachment.source._tag === "pasted-text";
    return heldFile(
      attachment.type,
      file,
      {
        Name: attachment.name,
        MimeType: attachment.mimeType,
        SizeBytes: file.size,
        PastedText: pastedText,
      },
      [await keyOf(attachment.type, file)],
    );
  };

  const uploadExpired = (attachmentId: string): Promise<boolean> =>
    rpc(
      request(WS_METHODS.assetsCreateUrl, { resource: { _tag: "attachment", attachmentId } }),
    ).then(
      () => false,
      (error: unknown) =>
        error instanceof Error && isAssetAttachmentNotFoundFailure(error.cause ?? error),
    );

  const release = (id: string, discard: boolean): string | null => {
    const removed = endPreparing(id);
    const entry = held.get(id);
    if (entry === undefined) {
      if (removed) show();
      return null;
    }
    held.delete(id);
    if (entry.PreviewUrl) URL.revokeObjectURL(entry.PreviewUrl);
    show();
    if (discard) {
      entry.Abort.abort();
      if (entry.Minted !== null) deleteUpload(entry.Minted);
    }
    return entry.Minted;
  };

  r.signal.addEventListener("abort", () => {
    for (const id of Array.from(preparing.keys())) endPreparing(id);
    for (const id of Array.from(held.keys())) release(id, true);
  });

  const kept = storedDraftFiles(params.ThreadId);
  const restored = Promise.all(kept.map((stored) => restoreOne(stored).catch(() => null))).then(
    (entries) => {
      const lost: string[] = [];
      for (const [index, entry] of entries.entries()) {
        if (entry === null) lost.push(kept[index]!.Id);
        else if (r.signal.aborted) {
          entry.Abort.abort();
          if (entry.PreviewUrl) URL.revokeObjectURL(entry.PreviewUrl);
        } else hold(entry);
      }
      show();
      if (lost.length > 0 && !r.signal.aborted) void r.emit({ Lost: lost });
    },
  );

  /** Fits an image to the provider's limits; null drops it as a repeat or a removal. */
  const prepareImage = async (id: string, source: File): Promise<IHeldFile | string | null> => {
    if (!preparing.has(id)) return null;
    const sourceKey = await keyOf("image", source);
    if (isHeld([sourceKey], preparing.get(id)?.Place)) return null;
    const prepared = await prepareImageForAttachment(
      source,
      PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
      storedResizeImages(),
    );
    if (!preparing.has(id)) return null;
    if (!prepared.ok) {
      return prepared.reason === "unreadable"
        ? `'${source.name}' could not be read as an image.`
        : `'${source.name}' is too large to attach, even after compression.`;
    }
    const file = prepared.file;
    const keys = file === source ? [sourceKey] : [sourceKey, await keyOf("image", file)];
    const image = preparing.get(id);
    if (image === undefined || isHeld(keys, image.Place)) return null;
    const described = { MimeType: file.type, SizeBytes: file.size, PastedText: false };
    return heldFile(
      "image",
      file,
      {
        ...described,
        Name: nameOr(file.name, "image"),
        ...(image.Place === undefined ? {} : { Place: image.Place }),
      },
      keys,
      id,
    );
  };

  r.onSupply(async (admitted) => {
    const place = admitted[0]?.Place;
    const placed = place === undefined ? {} : { Place: place };
    const ids = admitted.map(({ Kind, File: file }) => {
      const id = randomId();
      if (Kind === "image") {
        preparing.set(id, {
          Name: nameOr(file.name, "image"),
          Url: showsSource(file) ? URL.createObjectURL(file) : null,
          Prepared: false,
          ...placed,
        });
      }
      return id;
    });
    if (preparing.size > 0) show();
    await restored;
    const picked: IPickedFile[] = [];
    let error: string | null = null;
    for (const [index, { Kind, File: file, PastedText }] of admitted.entries()) {
      const id = ids[index]!;
      if (Kind === "file") {
        const key = attachmentKey(Kind, file);
        if (await isHeldFile(key, file, place)) continue;
        const described = {
          ...placed,
          Name: nameOr(file.name, Kind),
          MimeType: file.type,
          SizeBytes: file.size,
        };
        const entry = heldFile(Kind, file, { ...described, PastedText }, [key], id);
        picked.push(hold(entry));
        if (isKeptRecording(entry)) voiceRecordings.save(file, Date.now());
        startUpload(entry);
        continue;
      }
      const prepared = await prepareImage(id, file).catch(
        () => `'${file.name}' could not be read as an image.`,
      );
      if (typeof prepared === "string") error = prepared;
      else if (prepared !== null) {
        picked.push(hold(prepared));
        startUpload(prepared);
      }
    }
    // Shown until the draft has the images, or their tiles would go and come back.
    for (const id of ids) {
      const image = preparing.get(id);
      if (image !== undefined) image.Prepared = true;
    }
    setTimeout(() => {
      for (const id of ids) endPreparing(id);
      show();
    });
    return {
      // Read again, since a file can be removed or set aside while a later one prepares.
      Picked: picked.flatMap(({ Id }) => {
        const entry = held.get(Id);
        return entry === undefined ? [] : [pickedOf(entry)];
      }),
      Error: error,
      Preparing: preparingForMessage(),
    };
  });

  r.methods({
    upload: async (_ctx, id) => {
      await restored;
      const entry = held.get(id);
      if (entry === undefined) {
        throw serverFailure("That file is no longer held. Attach it again.");
      }
      let attachmentId: string;
      try {
        attachmentId = await entry.Upload;
        if (entry.File !== null && isKeptRecording(entry) && (await uploadExpired(attachmentId))) {
          throw serverFailure("The upload expired.");
        }
      } catch {
        if (!held.has(id)) throw serverFailure("That file was removed during its upload.");
        startUpload(entry);
        attachmentId = await entry.Upload;
      }
      return {
        type: entry.Kind,
        id: attachmentId,
        name: entry.Name,
        mimeType: entry.MimeType,
        sizeBytes: entry.SizeBytes,
        ...(entry.PastedText ? { source: { _tag: "pasted-text" } } : {}),
      } as IWireAttachment;
    },
    retry: async (_ctx, id) => {
      await restored;
      const entry = held.get(id);
      if (entry?.Status?.Phase === "failed") startUpload(entry);
    },
    remove: async (_ctx, id) => {
      await restored;
      const entry = held.get(id);
      if (entry !== undefined && isKeptRecording(entry)) voiceRecordings.forget(entry.Name);
      return release(id, true);
    },
    forget: async (_ctx, ids) => {
      await restored;
      for (const id of ids) release(id, false);
    },
    stored: async (_ctx, ids) => {
      await restored;
      const entries = ids.flatMap((id) => held.get(id) ?? []);
      const stored = await Promise.all(entries.map(storedOf));
      return stored.filter((file) => file !== null);
    },
    recall: async (_ctx, attachments) => {
      const entries = await Promise.all(attachments.map(download));
      const picked = entries.map(hold);
      for (const entry of entries) startUpload(entry);
      show();
      return picked;
    },
    // Follows stashCurrentPrompt in apps/web/src/components/chat/useComposerStash.ts.
    stash: async (_ctx, ids) => {
      await restored;
      if (preparingForMessage() > 0) return { Refused: "preparing" };
      const entries = ids.flatMap((id) => held.get(id) ?? []);
      const uploads = entries.filter((entry) => entry.Kind === "file");
      if (uploads.some((entry) => entry.Status?.Phase === "failed")) return { Refused: "failed" };
      if (uploads.some((entry) => entry.Status !== null)) return { Refused: "uploading" };
      const files: IStoredAttachment[] = [];
      const oversized: string[] = [];
      const unreadable: string[] = [];
      let chars = 0;
      for (const entry of entries) {
        if (entry.Kind === "file" || entry.File === null) {
          const stored = await storedOf(entry);
          if (stored === null) return { Refused: "failed" };
          files.push(stored);
          continue;
        }
        const fitted = await prepareImageForAttachment(
          entry.File,
          MAX_STASH_IMAGE_BYTES,
          storedResizeImages(),
        );
        const dataUrl = fitted.ok ? await readDataUrl(fitted.file).catch(() => null) : null;
        if (!fitted.ok && fitted.reason === "too-large") oversized.push(entry.Name);
        else if (!fitted.ok || dataUrl === null) unreadable.push(entry.Name);
        else if (chars + dataUrl.length > MAX_STASH_ENTRY_CHARS) oversized.push(entry.Name);
        else {
          chars += dataUrl.length;
          files.push({
            Id: entry.Id,
            Kind: "image",
            Name: fitted.file.name,
            MimeType: fitted.file.type,
            SizeBytes: fitted.file.size,
            PastedText: false,
            DataUrl: dataUrl,
          });
        }
      }
      return { Refused: null, Files: files, Oversized: oversized, Unreadable: unreadable };
    },
    unstash: async (_ctx, files, reserved) => {
      await restored;
      const [expired, entries] = await Promise.all([
        Promise.all(
          files.map((file) =>
            file.AttachmentId === undefined ? false : uploadExpired(file.AttachmentId),
          ),
        ),
        Promise.all(files.map((file) => restoreOne(file).catch(() => null))),
      ]);
      const result: IUnstashedFiles = { Picked: [], Expired: [], Unreadable: [], Skipped: [] };
      for (const [index, entry] of entries.entries()) {
        const name = files[index]!.Name;
        if (expired[index] && !entry?.File) result.Expired.push(name);
        else if (entry === null) result.Unreadable.push(name);
        else {
          const room = PROVIDER_SEND_TURN_MAX_ATTACHMENTS - reserved - preparingForMessage();
          const repeated = isHeld(entry.Keys);
          if (!repeated && result.Picked.length < room) {
            result.Picked.push(hold(entry));
            if (expired[index] || entry.Minted === null) startUpload(entry);
            continue;
          }
          if (entry.PreviewUrl !== null) URL.revokeObjectURL(entry.PreviewUrl);
          if (!repeated) result.Skipped.push(name);
        }
      }
      show();
      return result;
    },
    setAside: async (_ctx, place) => {
      await restored;
      for (const file of [...preparing.values(), ...held.values()]) {
        if (samePlace(file.Place, place)) delete file.Place;
      }
      show();
    },
  });
};
