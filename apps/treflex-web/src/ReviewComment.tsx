import { fileQuotePreview } from "@t3tools/client-runtime/user-message";
import type { ReviewCommentContextRecord } from "@t3tools/contracts";
import {
  formatReviewCommentFence,
  isFileQuoteReviewComment,
  resolveReviewCommentSectionTitle,
} from "@t3tools/shared/reviewCommentFormat";
import { createSignal, For, Show } from "solid-js";

import { Markdown } from "./Markdown";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";

export const kindOf = (comment: ReviewCommentContextRecord) =>
  isFileQuoteReviewComment(comment) ? "File excerpt" : "Review comment";

// The first button's tip would cover the note.
const cardFocus = () => null;

// Follows apps/web/src/components/chat/UserMessageReviewCommentCard.tsx, except that a diff's lines
// are a highlighted code block, as a file's are.
/** The file and lines a comment is on, what it says, and the lines themselves. */
export function ReviewCommentCard(props: { comment: ReviewCommentContextRecord }) {
  return (
    <div class="space-y-2 p-1 text-sm">
      <div class="space-y-1">
        <div dir="ltr" class="text-xs font-medium wrap-anywhere text-foreground">
          {props.comment.filePath}
        </div>
        <div class="text-2xs text-secondary-label">
          {resolveReviewCommentSectionTitle(props.comment)} · {props.comment.rangeLabel}
        </div>
      </div>
      <Show when={props.comment.text.trim()}>{(text) => <Markdown text={text()} fromUser />}</Show>
      <Show when={props.comment.diff.trim() !== ""}>
        <Markdown
          text={formatReviewCommentFence(props.comment.fenceLanguage ?? "diff", props.comment.diff)}
          fromUser={false}
        />
      </Show>
    </div>
  );
}

// Follows FileQuoteCard in apps/web/src/components/chat/UserMessageContextChips.tsx, without its
// highlighting.
/** Lines a sent message quotes with no comment on them; pressing it shows them all. */
export function FileQuoteCard(props: { quote: ReviewCommentContextRecord }) {
  const [open, setOpen] = createSignal(false);
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  const title = () => `${kindOf(props.quote)}, ${props.quote.label}`;
  return (
    <>
      <button
        ref={(element) => {
          setTrigger(element);
        }}
        type="button"
        class="block w-full min-w-0 cursor-pointer rounded-lg bg-black/10 px-2.5 py-1.5 text-start text-sm text-muted-foreground hover:bg-black/14 focus-visible:outline-2 focus-visible:outline-ring dark:bg-black/35 dark:hover:bg-black/50"
        aria-label={`${title()}. Show details`}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        onClick={() => setOpen((held) => !held)}
      >
        <span class="block truncate text-xs font-medium text-foreground/80" dir="auto">
          {props.quote.label}
        </span>
        <span dir="ltr" class="mt-0.5 block font-mono text-xs">
          <For each={fileQuotePreview(props.quote).lines} keyed={false}>
            {(line) => (
              <span class="flex min-h-lh gap-3">
                <span aria-hidden="true" class="tabular-nums opacity-80 select-none">
                  {line().number}
                </span>
                <span class="min-w-0 truncate whitespace-pre opacity-90">{line().text}</span>
              </span>
            )}
          </For>
        </span>
      </button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <PopoverPopup
            anchor={anchor()}
            side="top"
            width="lg"
            padding="compact"
            label={title()}
            initialFocus={cardFocus}
            onClose={() => setOpen(false)}
          >
            <ReviewCommentCard comment={props.quote} />
          </PopoverPopup>
        )}
      </Presence>
    </>
  );
}
