import {
  mediaFileReference,
  mediaReferenceFileName,
  mediaUrlReference,
} from "@t3tools/client-runtime/media-reference";
import { previewFileMimeType } from "@t3tools/client-runtime/state/attachments";
import type { AssetResource } from "@t3tools/contracts";
import { createContext, createSignal, Show, useContext } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { attachFileToDraft } from "./ComposerAttachments";
import { fetchFile, useFreshUrl } from "./fileDownload";
import { MessageSquarePlus } from "./icons";
import ThreadSession from "./ThreadSession";
import { Button } from "./ui/Button";

// Follows AttachPreviewFileButton in apps/web/src/components/chat/ExpandedImageDialog.tsx, and
// mediaFileName and readAttachmentFile in apps/web/src/components/media/MediaActions.tsx.

/** Whether media enlarged from here can go in the thread's message: the conversation's can. */
export const MediaAttaching = createContext<() => boolean>(() => false);

export interface IViewedMedia {
  Kind: "image" | "video";
  /** Names a file whose source doesn't. */
  Name: string;
  Source: { Direct: string } | { Resource: AssetResource };
}

function fileName({ Kind, Name, Source }: IViewedMedia): string {
  const reference =
    "Direct" in Source
      ? mediaUrlReference(Source.Direct)
      : Source.Resource._tag === "media-file"
        ? mediaFileReference(Source.Resource.path)
        : undefined;
  return (reference && mediaReferenceFileName(reference)) || Name || Kind;
}

async function readMedia(url: string): Promise<Blob> {
  const blob = await fetchFile(url).catch((cause: unknown) => {
    // What fetch throws for a refused or dropped request.
    if (!(cause instanceof TypeError)) throw cause;
    throw new Error(
      "The file could not be fetched. The host may block browser access (CORS), or the connection may be unavailable.",
    );
  });
  if (blob.type.split(";", 1)[0] === "text/html")
    throw new Error("This link returned a web page instead of media. Open the original URL.");
  return blob;
}

/** An enlarged image or video's "Add to chat", where the conversation offers it. */
export function AttachMedia(props: { media: IViewedMedia; disabled?: boolean }) {
  const offered = useContext(MediaAttaching);
  return (
    <Show when={offered()}>
      <AttachButton media={props.media} disabled={props.disabled === true} />
    </Show>
  );
}

function AttachButton(props: { media: IViewedMedia; disabled: boolean }) {
  const sessionState = useEntity(useProvider(ThreadSession));
  const freshUrl = useFreshUrl();
  const [attaching, setAttaching] = createSignal(false);
  const disabled = () => props.disabled || attaching();
  const attach = () => {
    const { media } = props;
    const { Kind: kind, Source } = media;
    setAttaching(true);
    void attachFileToDraft(sessionState().ThreadId, async () => {
      const blob = await readMedia(
        "Direct" in Source ? Source.Direct : await freshUrl(Source.Resource),
      );
      const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      const type = previewFileMimeType({ kind, reportedType: blob.type, head });
      return new File([blob], fileName(media), { type });
    }).finally(() => setAttaching(false));
  };
  return (
    <Button
      size="icon-sm"
      variant="media-close"
      class="absolute top-0 right-0 z-20"
      aria-label="Add to chat"
      data-tip="Add to chat"
      // Truly disabled, it would let the press through to the viewer, which closes on it.
      aria-disabled={disabled() ? "true" : undefined}
      onClick={(event) => {
        event.stopPropagation();
        if (!disabled()) attach();
      }}
    >
      <MessageSquarePlus aria-hidden="true" />
    </Button>
  );
}
