import { previewFileMimeType } from "@t3tools/client-runtime/state/attachments";
import { createContext, createSignal, Show, useContext } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { attachFileToDraft } from "./ComposerAttachments";
import { useFreshUrl } from "./fileDownload";
import { MessageSquarePlus } from "./icons";
import { type IViewedMedia, mediaFileName, readMedia } from "./media";
import ThreadSession from "./ThreadSession";
import { Button } from "./ui/Button";

// Follows AttachPreviewFileButton in apps/web/src/components/chat/ExpandedImageDialog.tsx.

/** Whether what's shown here can go in the thread's message: the conversation's media and replies can. */
export const MediaAttaching = createContext<() => boolean>(() => false);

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
      return new File([blob], mediaFileName(media), { type });
    }).finally(() => setAttaching(false));
  };
  return (
    <Button
      size="icon"
      variant="media-action"
      aria-label="Add to chat"
      data-tip="Add to chat"
      // Truly disabled, it would lose the focus while the file is read.
      aria-disabled={disabled() ? "true" : undefined}
      onClick={() => {
        if (!disabled()) attach();
      }}
    >
      <MessageSquarePlus aria-hidden="true" />
    </Button>
  );
}
