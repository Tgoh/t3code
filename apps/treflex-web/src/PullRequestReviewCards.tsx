// Follows PullRequestReviewAnnotation.tsx in apps/web/src/components/pullRequest, and the draft in
// apps/web/src/components/diffs/DiffCommentAnnotation.tsx.
import type { PullRequestActor, PullRequestComment } from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { For, onSettled, Show, untrack } from "solid-js";
import { useDispatch } from "treflex-solid";

import {
  FieldDictation,
  hasWords,
  type IFieldVoice,
  sendDictated,
  usePanelVoice,
} from "./FieldDictation";
import { Circle, CircleCheck, Hammer, MessageSquare, MessageSquarePlus, Trash2 } from "./icons";
import type { ILineComment } from "./Infrastructure/pullRequestDrafts";
import { staysInView } from "./LineNote";
import { setSectionOpen } from "./PullRequest";
import { PullRequestMarkdown } from "./PullRequestBody";
import { loadThreadComments, showResolved } from "./PullRequestCode";
import { Reactions, ResolveButton, useCommentEdit } from "./PullRequestCommentControls";
import { type IThreadItem, visibleBody } from "./pullRequestConversation";
import { isSendShortcut, PullRequestField } from "./PullRequestField";
import { findingKey, type IFinding } from "./pullRequestHandoffs";
import { ActorAvatar, ActorLabel, actorLogin } from "./pullRequestLook";
import { RelativeTime, usePage } from "./PullRequestParts";
import { editReply, removeLineComment, sendReply } from "./PullRequestWriting";
import { Button } from "./ui/Button";

const CARD = "mx-3 my-2 rounded-xl border bg-background p-3 text-sm shadow-sm";
const AVATARS = 3;
const SEND_HINT = `${isMacPlatform(navigator.platform) ? "⌘" : "Ctrl"} + Enter to send`;

/** The diff picks lines on a press, and the page's own shortcuts act on Escape. */
const stop = (event: Event) => event.stopPropagation();

const isComposing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

function onDraftKey(event: KeyboardEvent, does: { Send: () => void; Cancel: () => void }): void {
  if (isComposing(event)) {
    event.stopPropagation();
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    does.Cancel();
  } else if (isSendShortcut(event)) {
    event.preventDefault();
    if (!event.repeat) does.Send();
  }
}

function ThreadComment(props: { comment: PullRequestComment }) {
  const { detail, host } = usePage();
  const edit = useCommentEdit(() => props.comment);
  return (
    <article class="group min-w-0">
      <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <ActorLabel actor={props.comment.author} url={detail().url} />
        <span>
          <RelativeTime at={props.comment.createdAt} />
        </span>
        <Reactions comment={props.comment} />
      </div>
      <edit.Body class="mt-1">
        <div class="mt-1 flex items-start gap-1">
          <div class="min-w-0 flex-1 text-sm">
            <PullRequestMarkdown text={props.comment.body} host={host} />
          </div>
          <edit.Button />
        </div>
      </edit.Body>
    </article>
  );
}

function Reply(props: { threadId: string }) {
  const { panel, detail, completions } = usePage();
  const dispatch = useDispatch();
  const reply = () => panel().Code?.Replies[props.threadId];
  const voice = usePanelVoice(() =>
    reply()?.Open === true
      ? {
          Kind: "reply",
          PanelId: panel().$Id,
          Part: props.threadId,
          ProjectId: detail().projectId,
          Title: detail().title,
        }
      : null,
  );
  const change = (next: { Text?: string; Open?: boolean }) =>
    void dispatch(editReply, panel().$Id, props.threadId, next);
  const sending = () => reply()?.Sending === true;
  const blocked = () => sending() || !hasWords(voice, (reply()?.Text ?? "").trim() !== "");
  const send = () => {
    if (!blocked())
      sendDictated(
        voice,
        { Kind: "reply" },
        () => void dispatch(sendReply, panel().$Id, props.threadId),
      );
  };
  const cancel = () => {
    voice.forget();
    change({ Open: false });
  };
  let field: HTMLTextAreaElement | undefined;
  let opened = false;
  return (
    <Show
      when={reply()?.Open}
      fallback={
        <Button
          size="xs"
          variant="ghost"
          class="mt-2"
          onClick={() => {
            opened = true;
            change({ Open: true });
          }}
        >
          Reply
        </Button>
      }
    >
      <div class="mt-2" ref={staysInView()}>
        <PullRequestField
          completions={completions()}
          rows={3}
          value={reply()?.Text ?? ""}
          label="Reply to this conversation"
          placeholder="Reply"
          disabled={sending()}
          voice={voice}
          onValueChange={(Text) => change({ Text })}
          onKeyDown={(event) => onDraftKey(event, { Send: send, Cancel: cancel })}
          ref={(element) => {
            field = element;
            if (!opened) return;
            opened = false;
            requestAnimationFrame(() => element.focus({ preventScroll: true }));
          }}
        />
        <div class="mt-2 flex flex-wrap items-center justify-end gap-2">
          <FieldDictation voice={voice} box={() => field!} disabled={sending()} />
          <Button size="xs" variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button size="xs" disabled={blocked()} onClick={send}>
            Reply
          </Button>
        </div>
      </div>
    </Show>
  );
}

/** A conversation on a line of the diff, with every comment read so far. */
export function ThreadCard(props: {
  item: IThreadItem;
  /** Its name among the panel's folded parts. */
  name: string;
  openByDefault: boolean;
}) {
  const { panel, detail, allowed, addToChat, work } = usePage();
  const dispatch = useDispatch();
  const thread = () => props.item.Thread;
  const open = () => panel().Opened[props.name] ?? props.openByDefault;
  const loaded = () => panel().Code?.Loaded[thread().id];
  const comments = (): PullRequestComment[] => {
    const held = [props.item.Root, ...props.item.Replies];
    const known = new Set(held.map((comment) => comment.id));
    const more = (loaded()?.Comments ?? []).filter((comment) => !known.has(comment.id));
    return [
      ...held,
      ...more.map((comment): PullRequestComment => ({
        ...comment,
        kind: "review-comment",
        path: thread().path,
        reviewState: null,
      })),
    ];
  };
  const count = () => thread().commentCount ?? comments().length;
  const next = () => {
    const held = loaded();
    return (held === undefined ? thread().nextCommentsCursor : held.Next) ?? null;
  };
  const finding = (): IFinding | null => {
    const held = thread();
    return held.path === null ? null : { Kind: "thread", Thread: { ...held, path: held.path } };
  };
  const canReply = () =>
    allowed() && detail().capabilities.review.reply && detail().viewerPermissions.comment;
  return (
    <div
      class={`${CARD} border-border/70 ${open() ? "" : "py-1"}`}
      contenteditable={false}
      onPointerDown={stop}
    >
      <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Show when={thread().isResolved} fallback={<Circle class="size-3.5" />}>
          <CircleCheck class="size-3.5 text-success-foreground" />
        </Show>
        <button
          type="button"
          class="cursor-pointer hover:text-foreground"
          aria-expanded={open() ? "true" : "false"}
          onClick={() => void dispatch(setSectionOpen, panel().$Id, props.name, !open())}
        >
          {`${thread().isResolved ? "Resolved" : "Open"} · ${count()} ${count() === 1 ? "comment" : "comments"}`}
        </button>
        <Show when={thread().isOutdated}>
          <span>Outdated</span>
        </Show>
        <span class="ml-auto flex flex-wrap items-center gap-2">
          <Show when={work.canFix() ? finding() : null}>
            {(held) => (
              <Button
                size="compact"
                variant="ghost"
                disabled={work.running() !== null}
                onClick={() => work.fix(held())}
              >
                <Hammer class="size-3" />
                {work.running() === findingKey(held())
                  ? "Preparing..."
                  : work.session === null
                    ? "Fix in a thread"
                    : "Fix"}
              </Button>
            )}
          </Show>
          <Show
            when={
              addToChat !== null && comments().some((comment) => visibleBody(comment.body) !== null)
            }
          >
            <Button
              size="compact"
              variant="ghost"
              onClick={() =>
                addToChat?.({ ...props.item, Thread: { ...thread(), comments: comments() } })
              }
            >
              <MessageSquarePlus class="size-3" />
              Add to chat
            </Button>
          </Show>
          <ResolveButton item={props.item} compact />
        </span>
      </div>
      <Show when={open()}>
        <div class="mt-2 space-y-3">
          <For each={comments()} keyed={(comment) => comment.id}>
            {(comment) => <ThreadComment comment={comment()} />}
          </For>
        </div>
        <Show when={next()}>
          {(cursor) => (
            <div class="mt-2">
              <Button
                size="xs"
                variant="ghost"
                disabled={loaded()?.Loading === true}
                onClick={() =>
                  void dispatch(loadThreadComments, panel().$Id, thread().id, cursor())
                }
              >
                {loaded()?.Loading === true ? "Loading..." : "Load more comments"}
              </Button>
            </div>
          )}
        </Show>
        <Show when={canReply()}>
          <Reply threadId={thread().id} />
        </Show>
      </Show>
    </div>
  );
}

/** The conversations on one line. Resolved ones hide behind their authors' avatars. */
export function InlineThreads(props: { items: IThreadItem[] }) {
  const { panel } = usePage();
  const dispatch = useDispatch();
  const isShown = (item: IThreadItem) => panel().Code?.Shown[item.Id] === true;
  const resolved = () => props.items.filter((item) => item.Thread.isResolved);
  const allShown = () => resolved().every(isShown);
  const authors = () => {
    const held = new Map<string, PullRequestActor | null>();
    for (const { author } of resolved().flatMap((item) => item.Thread.comments))
      held.set(actorLogin(author), author);
    return [...held.values()].slice(0, AVATARS);
  };
  const label = () =>
    resolved().length === 1
      ? "Resolved conversation"
      : `${resolved().length} resolved conversations`;
  return (
    <>
      <Show when={resolved().length > 0}>
        {/* Over the line itself, which is the row above this one. */}
        <button
          type="button"
          data-resolved-threads
          data-tip={label()}
          aria-label={label()}
          aria-expanded={allShown() ? "true" : "false"}
          class="absolute right-3 bottom-full flex h-[var(--diffs-line-height,20px)] cursor-pointer items-center -space-x-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          contenteditable={false}
          onPointerDown={stop}
          onClick={() =>
            void dispatch(
              showResolved,
              panel().$Id,
              resolved().map((item) => item.Id),
              !allShown(),
            )
          }
        >
          <For each={authors()}>
            {(author) => <ActorAvatar actor={author} size="size-3.5 ring-1 ring-background" />}
          </For>
        </button>
      </Show>
      <For
        each={props.items.filter((item) => !item.Thread.isResolved || isShown(item))}
        keyed={(item) => item.Id}
      >
        {(item) => <ThreadCard item={item()} name={`code:${item().Id}`} openByDefault />}
      </For>
    </>
  );
}

export function PendingCard(props: { comment: ILineComment }) {
  const { panel } = usePage();
  const dispatch = useDispatch();
  return (
    <div
      class={`${CARD} border-dashed border-border/70`}
      contenteditable={false}
      onPointerDown={stop}
    >
      <div class="flex items-center gap-2 text-xs text-muted-foreground">
        <MessageSquare class="size-3.5" />
        <span>Pending. Sent when you submit the review</span>
        <Button
          size="icon-xs"
          variant="ghost"
          class="ml-auto"
          aria-label="Discard this comment"
          onClick={() => void dispatch(removeLineComment, panel().$Id, props.comment.id)}
        >
          <Trash2 class="size-3.5" />
        </Button>
      </div>
      <p
        class="mt-2 leading-relaxed wrap-anywhere whitespace-pre-wrap"
        dir={markdownProseDirection(props.comment.body)}
      >
        {props.comment.body}
      </p>
    </div>
  );
}

/** A comment being written on lines of the diff, for the review or for an agent. */
export function LineCommentDraft(props: {
  /** Where it goes: `src/a.ts:12`. */
  place: string;
  text: string;
  /** Without it, it can only go to the agent. */
  onReview: (() => void) | null;
  onAgent: () => void;
  agentLabel?: string;
  agentPlaceholder?: string;
  onChange: (text: string) => void;
  onCancel: () => void;
  /** Read once: whether it was just begun, and takes the focus. */
  focused: boolean;
  /** Lets it be dictated. Read once. */
  voice?: IFieldVoice;
  /** Puts it in the review once what's being said is in it. */
  onReviewSpoken?: () => void;
}) {
  const { completions } = usePage();
  const voice = untrack(() => props.voice);
  const dictating = () => voice?.busy() === true;
  let field: HTMLTextAreaElement | undefined;
  onSettled(() => {
    if (!untrack(() => props.focused)) return undefined;
    const frame = requestAnimationFrame(() => {
      field?.focus({ preventScroll: true });
      field?.closest("[data-line-note]")?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  });
  const empty = () => props.text.trim() === "";
  const unasked = () => empty() || dictating();
  const blocked = () => {
    if (props.onReview === null) return unasked();
    return voice === undefined ? empty() : !hasWords(voice, !empty());
  };
  const ask = () => {
    voice?.forget();
    props.onAgent();
  };
  const send = () => {
    if (blocked()) return;
    if (props.onReview === null) ask();
    else if (dictating()) props.onReviewSpoken?.();
    else {
      voice?.forget();
      props.onReview();
    }
  };
  const cancel = () => {
    voice?.forget();
    props.onCancel();
  };
  return (
    <div
      ref={staysInView()}
      data-line-note
      class="px-3 py-2 font-sans text-foreground caret-foreground selection:bg-primary selection:text-primary-foreground"
      contenteditable={false}
      onPointerDown={stop}
    >
      <PullRequestField
        completions={props.onReview === null ? null : completions()}
        rows={3}
        value={props.text}
        label={`Comment on lines ${props.place}`}
        placeholder={
          props.onReview === null && props.agentPlaceholder !== undefined
            ? props.agentPlaceholder
            : "Add a comment…"
        }
        onValueChange={(text) => props.onChange(text)}
        voice={voice}
        onKeyDown={(event) => onDraftKey(event, { Send: send, Cancel: cancel })}
        ref={(element) => {
          field = element;
        }}
      />
      <div class="mt-1.5 flex flex-wrap items-center gap-1">
        <span class="mr-auto text-3xs text-muted-foreground/70">{SEND_HINT}</span>
        <Show when={voice}>{(held) => <FieldDictation voice={held()} box={() => field!} />}</Show>
        <Button variant="ghost-muted" size="xs" onClick={cancel}>
          Cancel
        </Button>
        <Show when={props.onReview !== null}>
          <Button size="xs" variant="outline" disabled={unasked()} onClick={ask}>
            {props.agentLabel ?? "Add to agent"}
          </Button>
        </Show>
        <Button size="xs" disabled={blocked()} onClick={send}>
          {props.onReview === null ? (props.agentLabel ?? "Add to agent") : "Add to review"}
        </Button>
      </div>
    </div>
  );
}
