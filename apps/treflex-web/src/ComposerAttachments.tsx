import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { wholeUploadPercent } from "@t3tools/client-runtime/upload-progress";
import type { AssetResource } from "@t3tools/contracts";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import {
  createProvider,
  useDispatch,
  useEntity,
  useProvider,
  useResource,
  useSelect,
} from "treflex-solid";
import { createSignal, For, onSettled, Show, untrack } from "solid-js";

import {
  admitFiles,
  attachmentDetail,
  clipboardHtmlImageContent,
  clipboardImageNotReady,
  foldPastedText,
  imagesToAttachBesidePastedText,
  recordingSeconds,
  shouldHandleAttachmentPaste,
  splitTransferredFiles,
} from "./attachmentIntake";
import { ATTACH_TO_COMPOSER_EVENT, type IAttachToComposer } from "./composerFocus";
import { useAttachmentPreview } from "./ContextChip";
import Environment from "./Environment";
import { File as FileIcon, RefreshCw, X } from "./icons";
import { useGallery } from "./ImageDialog";
import type { IWireAttachment } from "./Infrastructure/commandEffects";
import type { IComposerFilesView, IFileStatus, IPickedFile } from "./Infrastructure/composerFiles";
import { EMPTY_MEDIA_URL, type IMediaUrl, loadMediaUrl, mediaFailed } from "./markdownImage";
import { type IFilePlace, isQueuedPlace, samePlace } from "./questions";
import ThreadSession, {
  addAttachments,
  addQueuedFiles,
  cancelHeldSend,
  type IThreadSession,
  questionTarget,
  queuedAttachments,
  removeAttachment,
  retryAttachment,
} from "./ThreadSession";
import { Button } from "./ui/Button";
import { toastManager } from "./ui/toastStore";
import { VoicePlayer } from "./VoicePlayer";

export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Takes files into the message being written, into the question holding the composer, or into the
 * edit of `queuedRunId`.
 */
export function useAttachmentIntake(queuedRunId?: string) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const sessionState = useEntity(session);
  const sessionQuestionTarget = useSelect(questionTarget, session);
  const edited = useSelect(
    (held: IThreadSession) => queuedAttachments(held, queuedRunId ?? ""),
    session,
  );
  const files = useResource(() => sessionState(), "Composer/Files");
  /** Where files go now: null for the message, and a null `Place` for a question that takes none. */
  const target = (): { Place: IFilePlace | null } | null =>
    queuedRunId === undefined ? sessionQuestionTarget() : { Place: { QueuedRunId: queuedRunId } };
  /** An image is listed as preparing for a moment after the draft has it, so those are left out. */
  const preparing = (place: IFilePlace | null | undefined) => {
    const { Attachments, QuestionFiles, QueuedFiles } = sessionState();
    const landed = [...Attachments, ...QuestionFiles, ...QueuedFiles];
    return (files.value()?.Preparing ?? []).filter(
      ({ Id, Place }) => samePlace(Place, place) && !landed.some((file) => file.Id === Id),
    );
  };
  /** The names of what counts against the limit where files go now: a question's whole request. */
  const attachedNames = (held = target()): string[] => {
    const place = held?.Place;
    const { Attachments, QuestionFiles } = sessionState();
    if (place == null) return [...Attachments, ...preparing(null)].map((file) => file.Name);
    if (isQueuedPlace(place)) {
      const { Sent, Added } = edited();
      return [
        ...Sent.map((file) => file.name),
        ...[...Added, ...preparing(place)].map((file) => file.Name),
      ];
    }
    return [...QuestionFiles, ...(files.value()?.Preparing ?? [])]
      .filter(
        ({ Place: held }) =>
          held !== undefined && !isQueuedPlace(held) && held.RequestId === place.RequestId,
      )
      .map((file) => file.Name);
  };
  const land = (picked: IPickedFile[], error: string | null, waiting: number | null = null) => {
    if (queuedRunId === undefined) {
      dispatch(addAttachments, session, picked, error, waiting);
      return;
    }
    dispatch(addQueuedFiles, session, queuedRunId, picked);
    if (error !== null) toastManager.add({ type: "error", title: error });
  };
  /** Answers whether any were attached. A null `held` puts them in the message, question or not. */
  const addFiles = async (
    picked: File[],
    pastedText = false,
    held = target(),
  ): Promise<boolean> => {
    if (picked.length === 0) return false;
    if (held?.Place === null) {
      toastManager.add({ type: "error", title: "This question cannot accept attachments." });
      return false;
    }
    let attached = false;
    const place = held === null ? {} : { Place: { ...held.Place } };
    const admitted = admitFiles(picked, {
      Reserved: attachedNames(held).length,
      FileLimit: environmentState().FileAttachmentLimit,
      UploadRoute: environmentState().UploadRoute,
      PastedText: pastedText,
    });
    const accepted = admitted.Accepted.map((file) => ({ ...file, ...place }));
    const others = accepted.filter((file) => file.Kind === "file");
    const images = accepted.filter((file) => file.Kind === "image");
    // Images prepare for seconds, so other files are supplied first and show at once.
    for (const group of [others, images]) {
      if (group.length === 0) continue;
      if (group === images && held === null) dispatch(cancelHeldSend, session);
      const supplied = await files.supply(group);
      if (supplied === undefined) {
        land([], "Attachments aren't available right now. Try again.", 0);
        return attached;
      }
      attached ||= supplied.Picked.length > 0;
      const pasted = pastedText ? supplied.Picked[0] : undefined;
      land(supplied.Picked, supplied.Error ?? admitted.Error, supplied.Preparing);
      // Follows the large-paste toast in apps/web/src/components/chat/useComposerAttachmentIntake.ts.
      if (pasted !== undefined) {
        toastManager.add({
          type: "info",
          title: `Large paste attached as ${pasted.Name}`,
          description: `${formatAttachmentSize(pasted.SizeBytes, undefined, undefined)} · Use ${
            IS_MAC ? "⌘⇧V" : "Ctrl+Shift+V"
          } to keep a large paste inline.`,
          data: { hideCopyButton: true },
        });
      }
    }
    if (admitted.Accepted.length === 0) land([], admitted.Error);
    return attached;
  };
  const addFolders = (folders: File[]) => {
    const folder = folders.at(-1);
    if (folder === undefined) return;
    toastManager.add({
      type: "error",
      title: `Couldn't get the path of "${folder.name}"`,
      description: "Type the folder path with @ instead.",
    });
  };
  /**
   * Attaches pasted files and folders, and says whether it took the paste. Follows
   * routeComposerPaste in apps/web/src/components/chat/ChatComposer.tsx.
   */
  const pasteFiles = (data: DataTransfer, bypass: boolean): boolean => {
    const { files: pasted, folders, unreadyImages } = splitTransferredFiles(data);
    const types = Array.from(data.types);
    if (clipboardImageNotReady({ types, files: pasted, folders, unreadyImages })) {
      land([], "The pasted image has not finished copying. Paste again in a moment.");
      return true;
    }
    const plainText = data.getData("text/plain");
    const htmlImageContent =
      pasted.length > 0 && plainText.length > 0
        ? clipboardHtmlImageContent(data.getData("text/html"))
        : "none";
    if (
      folders.length > 0 ||
      (pasted.length > 0 &&
        shouldHandleAttachmentPaste({
          files: pasted,
          plainText,
          bypassAutoAttachment: bypass,
          htmlIsOnlyImage: htmlImageContent === "only-image",
        }))
    ) {
      addFolders(folders);
      void addFiles(pasted);
      return true;
    }
    const beside = imagesToAttachBesidePastedText({
      files: pasted,
      plainText,
      bypassAutoAttachment: bypass,
      htmlHasImageAndText: htmlImageContent === "image-and-text",
    });
    if (beside.length > 0) void addFiles(beside);
    return false;
  };
  /** Turns a long paste into an attachment, and says whether it did instead of leaving it inline. */
  const foldPaste = (
    plainText: string,
    bypass: boolean,
    draftLength: number,
    selection: { start: number; end: number },
  ): boolean => {
    if (target()?.Place === null) return false;
    const names = attachedNames();
    const decision = foldPastedText({
      Text: plainText,
      Bypass: bypass,
      DraftLength: draftLength,
      Selection: selection,
      AttachedNames: names,
      Reserved: names.length,
      FileLimit: environmentState().FileAttachmentLimit,
    });
    if (decision.Kind === "inline") return false;
    if (decision.Kind === "refuse") {
      toastManager.add({
        type: "error",
        title: decision.Title,
        description: decision.Description,
        data: { hideCopyButton: true },
      });
    } else void addFiles([decision.File], true);
    return true;
  };
  return { files, target, preparing, addFiles, addFolders, pasteFiles, foldPaste };
}

/**
 * Attaches a file to the thread's draft with the same checks as Attach files, and answers whether
 * `read` gave it one. The draft can't be sent or stashed until it has. Moves no focus.
 */
export async function attachFileToDraft(
  threadId: string,
  read: () => Promise<File>,
): Promise<boolean> {
  const request: IAttachToComposer = { ThreadId: threadId, Read: read, Taken: null };
  window.dispatchEvent(new CustomEvent(ATTACH_TO_COMPOSER_EVENT, { detail: request }));
  if (request.Taken !== null) return request.Taken;
  toastManager.add({
    type: "error",
    title: "Unable to add to chat",
    description: "The chat isn't ready to accept input right now.",
  });
  return false;
}

// Follows the upload overlays in apps/web/src/components/chat/ComposerAttachmentStrip.tsx.
function UploadStatus(props: {
  status: IFileStatus | undefined;
  name: string;
  tile?: boolean;
  onRetry: () => void;
}) {
  const progress = () => {
    const status = props.status;
    return status?.Phase === "uploading" ? `${wholeUploadPercent(status.Progress)}%` : null;
  };
  const failure = () => {
    const status = props.status;
    return status?.Phase === "failed" ? status.Error : null;
  };
  return (
    <>
      <Show when={progress()}>
        {(label) => (
          <span
            class={
              props.tile
                ? "pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground"
                : "flex-none text-[0.75rem] text-secondary-label tabular-nums"
            }
          >
            {label()}
          </span>
        )}
      </Show>
      <Show when={failure()}>
        {(error) => (
          <span class={props.tile ? "absolute bottom-1 left-1 flex" : "flex flex-none"}>
            <Button
              variant={props.tile ? "overlay" : "ghost"}
              size="icon-xs"
              aria-label={`Retry upload for ${props.name}`}
              data-tip={error()}
              onClick={() => props.onRetry()}
            >
              <RefreshCw />
            </Button>
          </span>
        )}
      </Show>
    </>
  );
}

const TILE = "relative size-14 overflow-hidden rounded-xl";

function ImageTile(props: {
  url: string | null;
  name: string;
  image?: (element: HTMLImageElement) => void;
  onError?: () => void;
}) {
  return (
    <Show
      when={props.url}
      fallback={
        <span
          class="flex size-full items-center justify-center bg-muted outline -outline-offset-1 outline-(--media-ring) [&_svg]:size-5"
          role="img"
          aria-label={props.name}
        >
          <FileIcon />
        </span>
      }
    >
      {(url) => (
        <img
          ref={(element) => props.image?.(element)}
          src={url()}
          alt={props.name}
          class="block size-full object-cover outline -outline-offset-1 outline-(--media-ring)"
          onError={() => props.onError?.()}
        />
      )}
    </Show>
  );
}

const TileUrl = createProvider<IMediaUrl>("AttachmentTileUrl", { component: true });

function SentImageTile(props: { file: IWireAttachment }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const local = useProvider(TileUrl, () => ({ ...EMPTY_MEDIA_URL }));
  const localState = useEntity(local);
  const dispatch = useDispatch();
  const resource = untrack((): AssetResource => ({
    _tag: "attachment",
    attachmentId: props.file.id,
  }));
  onSettled(() => {
    dispatch(loadMediaUrl, local, sessionState().EnvironmentId, resource);
  });
  return (
    <ImageTile
      url={localState().Failed ? null : localState().Url}
      name={props.file.name}
      onError={() => dispatch(mediaFailed, local, sessionState().EnvironmentId, resource)}
    />
  );
}

/** An image waiting in the message box, which opens once it's ready. */
function HeldImageTile(props: { url: string | null; name: string; ready: boolean }) {
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const url = () => (props.url === failedUrl() ? null : props.url);
  const gallery = useGallery(() => ({
    Kind: "image",
    Name: props.name,
    Src: url(),
    Source: { Direct: props.url ?? "" },
  }));
  return (
    <>
      <button
        type="button"
        class="block size-full border-0 bg-transparent p-0 not-disabled:cursor-zoom-in"
        aria-label={`Preview ${props.name}`}
        disabled={!props.ready || url() === null}
        onClick={gallery.expand}
      >
        <ImageTile
          image={gallery.hold}
          url={url()}
          name={props.name}
          onError={() => setFailedUrl(props.url)}
        />
      </button>
      {gallery.dialog()}
    </>
  );
}

function RemoveImage(props: { name: string; disabled: boolean; onRemove: () => void }) {
  return (
    <span class="absolute right-1 top-1 flex">
      <Button
        variant="media-close"
        size="icon-xs"
        aria-label={`Remove ${props.name}`}
        data-tip={`Remove ${props.name}`}
        disabled={props.disabled}
        onClick={() => props.onRemove()}
      >
        <X />
      </Button>
    </span>
  );
}

function RemoveFile(props: { name: string; disabled: boolean; onRemove: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`Remove ${props.name}`}
      data-tip={`Remove ${props.name}`}
      disabled={props.disabled}
      onClick={() => props.onRemove()}
    >
      <X />
    </Button>
  );
}

function FileLabel(props: {
  name: string;
  sizeBytes: number;
  pastedText: boolean;
  onOpen?: (() => void) | undefined;
}) {
  const label = () => (props.pastedText ? "Pasted text" : props.name);
  return (
    <>
      <FileIcon />
      <Show when={props.onOpen} fallback={<span class="min-w-0 flex-1 truncate">{label()}</span>}>
        {(open) => (
          <button
            type="button"
            class="min-w-0 flex-1 cursor-pointer truncate rounded-sm border-0 bg-transparent p-0 text-left hover:underline focus-visible:outline-2"
            aria-label={`Preview ${label()}`}
            onClick={() => open()()}
          >
            {label()}
          </button>
        )}
      </Show>
      <span class="flex-none text-[0.75rem] text-secondary-label">
        {attachmentDetail(props.name, props.sizeBytes, props.pastedText)}
      </span>
    </>
  );
}

const isPastedText = (file: IWireAttachment): boolean =>
  "source" in file &&
  file.source !== undefined &&
  "_tag" in file.source &&
  file.source._tag === "pasted-text";

const shownName = (name: string, seconds: number | null) => (seconds === null ? name : "Voice");

/** Images as tiles, then other files as rows, a recording with its player. */
export function AttachmentStrip(props: {
  /** What a sent message already holds. */
  sent?: ReadonlyArray<IWireAttachment>;
  files: ReadonlyArray<IPickedFile>;
  preparing: IComposerFilesView["Preparing"];
  imagesClass: string;
  filesClass: string;
  disabled?: boolean;
  /** Takes one of `sent` off; without it they only show. */
  onRemoveSent?: ((id: string) => void) | undefined;
}) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const held = useResource(() => sessionState(), "Composer/Files");
  const status = (id: string) => held.value()?.Status[id];
  const disabled = () => props.disabled === true;
  const sentImages = () => (props.sent ?? []).filter((file) => file.type === "image");
  const sentFiles = () => (props.sent ?? []).filter((file) => file.type !== "image");
  const images = () => props.files.filter((file) => file.Kind === "image");
  const files = () => props.files.filter((file) => file.Kind === "file");
  /** One list, so an image keeps its tile when it turns from preparing to ready. */
  const heldImages = () => {
    const ready = images().map(({ Id, Name }) => ({ Id, Name, Ready: true }));
    const waiting = props.preparing.filter(({ Id }) => !ready.some((image) => image.Id === Id));
    return [...ready, ...waiting.map(({ Id, Name }) => ({ Id, Name, Ready: false }))];
  };
  const openPreview = useAttachmentPreview();
  /** Opens a file the server has; one still on its way has nothing to show yet. */
  const opens = (file: IPickedFile) => {
    const id = held.value()?.Uploaded[file.Id];
    if (id === undefined) return undefined;
    const { Name: name, MimeType: mimeType, SizeBytes: sizeBytes } = file;
    return () => openPreview({ type: "file", id, name, mimeType, sizeBytes } as IWireAttachment);
  };
  const remove = (id: string) => dispatch(removeAttachment, session, id);
  const retry = (id: string) => dispatch(retryAttachment, session, id);
  const playable = (file: IPickedFile) => {
    const view = held.value();
    return (
      status(file.Id)?.Phase !== "failed" &&
      (view?.Previews[file.Id] ?? view?.Uploaded[file.Id]) !== undefined
    );
  };
  return (
    <>
      <Show when={sentImages().length + images().length + props.preparing.length > 0}>
        <ul class={`m-0 flex list-none flex-wrap gap-2 ${props.imagesClass}`} data-image-gallery>
          <For each={sentImages()} keyed={(file) => file.id}>
            {(file) => (
              <li class={TILE}>
                <SentImageTile file={file()} />
                <Show when={props.onRemoveSent}>
                  {(removeSent) => (
                    <RemoveImage
                      name={file().name}
                      disabled={disabled()}
                      onRemove={() => removeSent()(file().id)}
                    />
                  )}
                </Show>
              </li>
            )}
          </For>
          <For each={heldImages()} keyed={(image) => image.Id}>
            {(image) => (
              <li class={TILE}>
                <HeldImageTile
                  url={held.value()?.Previews[image().Id] ?? null}
                  name={image().Name}
                  ready={image().Ready}
                />
                <Show
                  when={image().Ready}
                  fallback={
                    <span class="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground">
                      Preparing
                    </span>
                  }
                >
                  <UploadStatus
                    status={status(image().Id)}
                    name={image().Name}
                    tile
                    onRetry={() => retry(image().Id)}
                  />
                </Show>
                <RemoveImage
                  name={image().Name}
                  disabled={disabled()}
                  onRemove={() => remove(image().Id)}
                />
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={sentFiles().length + files().length > 0}>
        <ul class={`m-0 flex list-none flex-col gap-0.5 [&_svg]:size-3.5 ${props.filesClass}`}>
          <For each={sentFiles()} keyed={(file) => file.id}>
            {(file) => (
              <li class="flex min-w-0 items-center gap-2 text-[0.875rem]">
                <Show
                  when={props.onRemoveSent !== undefined ? voiceMessageDuration(file()) : null}
                  fallback={
                    <>
                      <FileLabel
                        name={shownName(file().name, voiceMessageDuration(file()))}
                        sizeBytes={file().sizeBytes}
                        pastedText={isPastedText(file())}
                      />
                      <Show when={props.onRemoveSent}>
                        {(removeSent) => (
                          <RemoveFile
                            name={file().name}
                            disabled={disabled()}
                            onRemove={() => removeSent()(file().id)}
                          />
                        )}
                      </Show>
                    </>
                  }
                >
                  {(seconds) => (
                    <VoicePlayer
                      name={file().name}
                      seconds={seconds()}
                      mimeType={file().mimeType}
                      attachmentId={file().id}
                      environmentId={sessionState().EnvironmentId}
                      onOpen={() => openPreview(file())}
                      disabled={disabled()}
                      onRemove={() => props.onRemoveSent?.(file().id)}
                    />
                  )}
                </Show>
              </li>
            )}
          </For>
          <For each={files()}>
            {(file) => (
              <li class="flex min-w-0 items-center gap-2 text-[0.875rem]">
                <Show
                  when={playable(file) ? recordingSeconds(file) : null}
                  fallback={
                    <>
                      <FileLabel
                        name={shownName(file.Name, recordingSeconds(file))}
                        sizeBytes={file.SizeBytes}
                        pastedText={file.PastedText}
                        onOpen={opens(file)}
                      />
                      <UploadStatus
                        status={status(file.Id)}
                        name={file.Name}
                        onRetry={() => retry(file.Id)}
                      />
                      <RemoveFile
                        name={file.Name}
                        disabled={disabled()}
                        onRemove={() => remove(file.Id)}
                      />
                    </>
                  }
                >
                  {(seconds) => (
                    <VoicePlayer
                      name={file.Name}
                      seconds={seconds()}
                      mimeType={file.MimeType}
                      heldUrl={held.value()?.Previews[file.Id]}
                      attachmentId={held.value()?.Uploaded[file.Id]}
                      environmentId={sessionState().EnvironmentId}
                      onOpen={opens(file)}
                      disabled={disabled()}
                      onRemove={() => remove(file.Id)}
                    />
                  )}
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </>
  );
}
