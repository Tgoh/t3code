// What a comment lets a person do on both tabs, from PullRequestReactions.tsx,
// PullRequestResolveThreadButton.tsx and CommentBody in PullRequestSummaryTab.tsx in
// apps/web/src/components/pullRequest.
import {
  canEditPullRequestComment,
  canResolvePullRequestThread,
} from "@t3tools/client-runtime/pull-request-editing";
import { canReactPullRequestComment } from "@t3tools/client-runtime/pull-request-reactions";
import type { PullRequestComment } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, Show } from "solid-js";
import { useDispatch } from "treflex-solid";

import type { IThreadItem } from "./pullRequestConversation";
import { PullRequestEditButton, PullRequestEditor } from "./PullRequestField";
import { ReactionBar, usePage } from "./PullRequestParts";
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

/** A comment's reactions, with the viewer's presses that haven't been answered yet. */
export function Reactions(props: { comment: PullRequestComment }) {
  const { panel, detail, allowed } = usePage();
  const dispatch = useDispatch();
  const shown = createMemo(() =>
    shownReactions(props.comment.reactions ?? [], panel().Reacting[props.comment.id]),
  );
  return (
    <ReactionBar
      class="ml-auto justify-end"
      reactions={shown()}
      allowed={allowed() && canReactPullRequestComment(detail(), props.comment)}
      onToggle={(content, reacted) =>
        void dispatch(reactToComment, panel().$Id, props.comment.id, content, reacted)
      }
    />
  );
}

export function ResolveButton(props: { item: IThreadItem; compact?: boolean }) {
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
        size={props.compact === true ? "compact" : "xs"}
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
  const { panel, detail, host, allowed, completions } = usePage();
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
            host={host}
            completions={completions()}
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
