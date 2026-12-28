// What a comment lets a person do on both tabs, from PullRequestReactions.tsx,
// PullRequestResolveThreadButton.tsx and CommentBody in PullRequestSummaryTab.tsx in
// apps/web/src/components/pullRequest.
import {
  canEditPullRequestComment,
  canResolvePullRequestThread,
} from "@t3tools/client-runtime/pull-request-editing";
import {
  canReactPullRequestComment,
  PULL_REQUEST_REACTION_ORDER,
  pullRequestReactionEmoji,
  pullRequestReactionName,
  pullRequestReactionTooltip,
} from "@t3tools/client-runtime/pull-request-reactions";
import type { PullRequestComment, PullRequestReactionContent } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useDispatch } from "treflex-solid";

import { SmilePlus } from "./icons";
import type { IThreadItem } from "./pullRequestConversation";
import { PullRequestEditButton, PullRequestEditor } from "./PullRequestField";
import { usePage } from "./PullRequestParts";
import { shownReactions } from "./pullRequestRules";
import {
  cancelEdit,
  commentEdit,
  editText,
  reactToComment,
  resolveConversation,
  saveComment,
} from "./PullRequestWriting";
import { Button } from "./ui/Button";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";

const PILL =
  "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** A comment's reactions, which toggle, and a picker for the rest. */
export function Reactions(props: { comment: PullRequestComment }) {
  const { panel, detail, allowed } = usePage();
  const dispatch = useDispatch();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const shown = createMemo(() =>
    shownReactions(props.comment.reactions ?? [], panel().Reacting[props.comment.id]),
  );
  const reacts = () => allowed() && canReactPullRequestComment(detail(), props.comment);
  const reacted = (content: PullRequestReactionContent) =>
    shown().find((reaction) => reaction.content === content)?.viewerHasReacted === true;
  const toggle = (content: PullRequestReactionContent) =>
    void dispatch(reactToComment, panel().$Id, props.comment.id, content, !reacted(content));
  return (
    <Show when={shown().length > 0 || reacts()}>
      <span class="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1">
        <For each={shown()} keyed={(reaction) => reaction.content}>
          {(reaction) => (
            <button
              type="button"
              aria-pressed={reaction().viewerHasReacted ? "true" : "false"}
              aria-label={`${pullRequestReactionName(reaction().content)}, ${reaction().count}`}
              data-tip={pullRequestReactionTooltip(reaction())}
              disabled={!reacts()}
              class={`${PILL} ${
                reaction().viewerHasReacted
                  ? "border-primary/60 bg-primary/10 text-foreground"
                  : "border-border/70 bg-muted/40 text-muted-foreground"
              } ${reacts() ? "cursor-pointer hover:border-primary/60" : "cursor-default"}`}
              onClick={() => toggle(reaction().content)}
            >
              <span aria-hidden="true">{pullRequestReactionEmoji(reaction().content)}</span>
              <span class="tabular-nums">{reaction().count}</span>
            </button>
          )}
        </For>
        <Show when={reacts()}>
          <button
            type="button"
            aria-label="Add a reaction"
            aria-haspopup="dialog"
            class="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/70 px-1.5 text-xs text-muted-foreground outline-none transition-colors hover:border-primary/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={(event) => setAnchor(event.currentTarget)}
          >
            <SmilePlus aria-hidden="true" class="size-3.5" />
          </button>
          <Presence when={anchor()}>
            {(held) => (
              <PopoverPopup
                anchor={held()}
                align="start"
                side="top"
                padding="compact"
                label="Reactions"
                onClose={() => setAnchor(null)}
              >
                <div class="flex items-center gap-0.5">
                  <For each={PULL_REQUEST_REACTION_ORDER}>
                    {(content) => (
                      <button
                        type="button"
                        aria-pressed={reacted(content) ? "true" : "false"}
                        aria-label={pullRequestReactionName(content)}
                        class={`flex size-7 cursor-pointer items-center justify-center rounded-md text-base outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${reacted(content) ? "bg-primary/10" : ""}`}
                        onClick={() => {
                          setAnchor(null);
                          toggle(content);
                        }}
                      >
                        <span aria-hidden="true">{pullRequestReactionEmoji(content)}</span>
                      </button>
                    )}
                  </For>
                </div>
              </PopoverPopup>
            )}
          </Presence>
        </Show>
      </span>
    </Show>
  );
}

export function ResolveButton(props: { item: IThreadItem }) {
  const { panel, detail, allowed } = usePage();
  const dispatch = useDispatch();
  const thread = () => props.item.Thread;
  return (
    <Show
      when={
        allowed() &&
        detail().capabilities.review.resolve &&
        canResolvePullRequestThread(detail(), thread())
      }
    >
      <Button
        size="xs"
        variant="ghost"
        class="shrink-0"
        disabled={panel().Resolving[thread().id] === true}
        onClick={() =>
          void dispatch(resolveConversation, panel().$Id, thread().id, !thread().isResolved)
        }
      >
        {thread().isResolved ? "Unresolve" : "Resolve"}
      </Button>
    </Show>
  );
}

/** What changing a comment takes: whether it's allowed or under way, and the button and editor. */
export function useCommentEdit(comment: () => PullRequestComment) {
  const { panel, detail, allowed } = usePage();
  const dispatch = useDispatch();
  const edit = () => panel().Edits[commentEdit(comment().id)] ?? null;
  const editable = () => allowed() && canEditPullRequestComment(detail(), comment());
  let opened = false;
  return {
    editing: () => edit() !== null,
    editable,
    Button: () => (
      <Show when={editable() && edit() === null}>
        <PullRequestEditButton
          label="Edit comment"
          onClick={() => {
            opened = true;
            void dispatch(editText, panel().$Id, commentEdit(comment().id), comment().body);
          }}
        />
      </Show>
    ),
    /** The editor while it's open, and otherwise the comment. */
    Body: (props: { class?: string; children: JSX.Element }) => (
      <Show when={edit()} fallback={props.children}>
        {(held) => (
          <PullRequestEditor
            class={props.class ?? ""}
            text={held().Text}
            label="Edit comment"
            saving={held().Saving}
            focused={opened}
            onChange={(text) =>
              void dispatch(editText, panel().$Id, commentEdit(comment().id), text)
            }
            onSave={() =>
              void dispatch(saveComment, panel().$Id, { id: comment().id, kind: comment().kind })
            }
            onCancel={() => {
              opened = false;
              void dispatch(cancelEdit, panel().$Id, commentEdit(comment().id));
            }}
          />
        )}
      </Show>
    ),
  };
}
