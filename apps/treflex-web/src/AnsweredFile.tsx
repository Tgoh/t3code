import type { UserInputAttachmentAnswerPayload } from "@t3tools/contracts";
import { Show, untrack } from "solid-js";

import { useMediaUrl } from "./Markdown";

type IAnsweredFile = UserInputAttachmentAnswerPayload["attachmentsByQuestionId"][string][number];

// Follows QuestionAnswerHistory in apps/web/src/components/chat/TimelineWorkEntryRow.tsx.
/** A file attached to an answer, as a link that opens it, with a thumbnail for an image. */
export function AnsweredFile(props: { file: IAnsweredFile }) {
  const media = useMediaUrl({ _tag: "attachment", attachmentId: untrack(() => props.file.id) });
  const url = () => (media.state.Failed ? null : media.state.Url);
  return (
    <a
      href={url() ?? undefined}
      target="_blank"
      rel="noreferrer"
      class="text-sm text-muted-foreground underline"
    >
      <Show when={props.file.type === "image" ? url() : null} fallback={props.file.name}>
        {(src) => (
          <img
            src={src()}
            alt={props.file.name}
            class="h-20 max-w-32 rounded object-contain"
            onError={() => media.failed()}
          />
        )}
      </Show>
    </a>
  );
}
