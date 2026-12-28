// Follows apps/web/src/components/pullRequest/PullRequestTimelineTab.tsx.
import {
  newestPullRequestCommitTime,
  pullRequestReviewFreshness,
} from "@t3tools/client-runtime/pull-request-reviewers";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestActor, PullRequestComment, PullRequestCommit } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { useDispatch } from "treflex-solid";

import {
  ChevronDown,
  CircleCheck,
  ExternalLink,
  FileCodeCorner,
  GitCommitHorizontal,
  MessageSquare,
  MessageSquarePlus,
} from "./icons";
import { setSectionOpen } from "./PullRequest";
import { PullRequestMarkdown } from "./PullRequestBody";
import { showCommit } from "./PullRequestCode";
import { Reactions, ResolveButton, useCommentEdit } from "./PullRequestCommentControls";
import { hasWords } from "./pullRequestContext";
import {
  type ICommentItem,
  type IConversationItem,
  type IReviewOutcome,
  type IThreadItem,
  type ITimelineEvent,
  reviewOutcome,
  timelineEvents,
  timelineRows,
  visibleBody,
} from "./pullRequestConversation";
import {
  ActorAvatar,
  actorLogin,
  changeRequestTerms,
  Dot,
  OutcomeIcon,
  outcomeLabel,
  outcomeTone,
  PullRequestDiffStat,
  PullRequestGlyph,
} from "./pullRequestLook";
import {
  ActivityUnavailable,
  lastScroll,
  MoreReplies,
  RelativeTime,
  scrollName,
  TabScroller,
  usePage,
} from "./PullRequestParts";
import { Button, buttonVariants } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Skeleton } from "./ui/Skeleton";

const ROW =
  "relative mb-5 pl-12 [contain-intrinsic-block-size:auto_48px] [content-visibility:auto]";

/** The comment a link led to. Inset, because the fold around it clips an outer ring's sides. */
const LINKED = "rounded-lg ring-1 ring-primary/40 outline-none ring-inset";

const count = (total: number, one: string, many = `${one}s`) =>
  `${total} ${total === 1 ? one : many}`;

const ActorName = (props: { actor: PullRequestActor | null }) => (
  <span class="font-semibold text-foreground">{actorLogin(props.actor)}</span>
);

/** What stands on the timeline's line: who did it, or an icon when nobody is named. */
function Marker(props: {
  actor?: PullRequestActor | null | undefined;
  icon: JSX.Element;
  top?: string;
  left?: string;
  muted?: boolean;
}) {
  return (
    <span
      class={`absolute ${props.left ?? "left-0"} z-10 flex size-8 -translate-y-1/2 items-center justify-center bg-background ${props.top ?? "top-1/2"}`}
    >
      <Show
        when={props.actor}
        fallback={
          <span class="flex size-7 items-center justify-center bg-background text-muted-foreground">
            {props.icon}
          </span>
        }
      >
        {(actor) => (
          <ActorAvatar
            actor={actor()}
            size={`size-7 transition-opacity ${props.muted === true ? "opacity-45 grayscale" : ""}`}
          />
        )}
      </Show>
    </span>
  );
}

function AddToChatButton(props: { item: IConversationItem }) {
  const { addToChat } = usePage();
  return (
    <Show when={addToChat !== null && hasWords(props.item)}>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        class="-mt-1 shrink-0"
        aria-label="Add to chat"
        data-tip="Add to chat"
        onClick={() => addToChat?.(props.item)}
      >
        <MessageSquarePlus class="size-3" />
      </Button>
    </Show>
  );
}

const HostLink = (props: { url: string | null }) => (
  <Show when={props.url}>
    {(url) => (
      <a
        href={url()}
        target="_blank"
        rel="noopener"
        class={buttonVariants({
          variant: "ghost-muted",
          size: "icon-xs",
          class: "-mr-1 shrink-0",
        })}
        aria-label="Open activity on host"
      >
        <ExternalLink class="size-3" />
      </a>
    )}
  </Show>
);

const FilePath = (props: { path: string }) => (
  <span class="inline-flex min-w-0 items-center gap-1">
    <FileCodeCorner aria-hidden="true" class="size-3 shrink-0" />
    <span dir="ltr" class="truncate">
      {props.path}
    </span>
  </span>
);

const Meta = (props: { at: string; path: string | null }) => (
  <span class="flex min-w-0 flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
    <RelativeTime at={props.at} />
    <Show when={props.path}>
      {(path) => (
        <>
          <Dot />
          <FilePath path={path()} />
        </>
      )}
    </Show>
  </span>
);

function reviewState(state: string): string {
  const words = state.toLowerCase().replaceAll(/[_-]/gu, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function CommentCard(props: {
  comment: PullRequestComment;
  /** What the comment heads; null for a reply. */
  item: IConversationItem | null;
  showPath: boolean;
}) {
  const { host, linked } = usePage();
  const body = () => visibleBody(props.comment.body);
  const edit = useCommentEdit(() => props.comment);
  const isLinked = () => linked() === props.comment.id;
  return (
    <article
      data-linked={isLinked() ? "" : undefined}
      tabindex={isLinked() ? -1 : undefined}
      class={`group py-2 ${isLinked() ? LINKED : ""}`}
    >
      <div class="flex min-w-0 flex-wrap items-center gap-2 px-2">
        <div class="min-w-0 flex-1">
          <h2 class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
            <ActorName actor={props.comment.author} />
            <span class="text-muted-foreground">
              {props.comment.kind === "review" ? "reviewed" : "commented"}
            </span>
            <Show when={props.comment.reviewState}>
              {(state) => (
                <span class="text-3xs font-medium text-muted-foreground">
                  {reviewState(state())}
                </span>
              )}
            </Show>
          </h2>
          <div class="mt-1">
            <Meta at={props.comment.createdAt} path={props.showPath ? props.comment.path : null} />
          </div>
        </div>
        <edit.Button />
        <Show when={props.item?.Kind === "thread" ? props.item : null}>
          {(thread) => <ResolveButton item={thread()} />}
        </Show>
        <Show when={props.item}>{(item) => <AddToChatButton item={item()} />}</Show>
        <Reactions comment={props.comment} />
        <HostLink url={props.comment.url} />
      </div>
      <edit.Body class="mt-3 px-2 pb-2">
        <Show when={body()}>
          {(text) => (
            <div class="mt-3 px-2 pb-2">
              <PullRequestMarkdown text={text()} host={host} />
            </div>
          )}
        </Show>
      </edit.Body>
    </article>
  );
}

function CommentGroup(props: { id: string; comments: ICommentItem[] }) {
  const { panel, foldName, isLinked } = usePage();
  const dispatch = useDispatch();
  const name = () => foldName(props.id, props.comments);
  const open = () => panel().Opened[name()] ?? isLinked(props.comments);
  const authors = () => new Set(props.comments.map((item) => actorLogin(item.Root.author))).size;
  const first = () => props.comments[0]!;
  return (
    <div class={ROW}>
      <Marker
        actor={props.comments.find((item) => item.Root.author !== null)?.Root.author}
        icon={<MessageSquare class="size-3.5" />}
        top="top-6"
        muted={!open()}
      />
      <Collapsible
        open={open()}
        onOpenChange={(next) => void dispatch(setSectionOpen, panel().$Id, name(), next)}
      >
        <CollapsibleTrigger
          class={`flex w-full min-w-0 items-center gap-3 py-2 text-left transition-opacity hover:opacity-100 ${open() ? "text-foreground opacity-100" : "text-muted-foreground opacity-55"}`}
        >
          <span class="min-w-0 flex-1">
            <span class="block text-xs font-semibold">
              {count(props.comments.length, "comment")}
            </span>
            <span class="block truncate text-3xs text-muted-foreground">
              {count(authors(), "author")} · <RelativeTime at={first().At} />
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            class={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open() ? "rotate-180" : ""}`}
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div class="mt-1 space-y-1">
            <For each={props.comments} keyed={(item) => item.Id}>
              {(item) => <CommentCard comment={item().Root} item={item()} showPath />}
            </For>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

function ReviewThread(props: { item: IThreadItem }) {
  const { panel, foldName, isLinked } = usePage();
  const dispatch = useDispatch();
  const thread = () => props.item.Thread;
  const dismissed = () => reviewOutcome(props.item.Root.reviewState) === "dismissed";
  const settled = () => thread().isResolved || dismissed();
  // Named by its state too, so a thread that's resolved while open folds.
  const name = () => foldName(`thread:${props.item.Id}:${settled()}`, [props.item]);
  const open = () => panel().Opened[name()] ?? (!settled() || isLinked([props.item]));
  const replies = () => props.item.Replies.length + props.item.Unread;
  return (
    <div class={ROW}>
      <Marker
        actor={props.item.Root.author}
        icon={<MessageSquare class="size-3.5" />}
        top="top-4"
        muted={!open()}
      />
      <button
        type="button"
        class="flex w-full min-w-0 cursor-pointer items-center gap-2 px-2 py-2 text-left text-2xs text-muted-foreground hover:text-foreground"
        aria-expanded={open() ? "true" : "false"}
        onClick={() => void dispatch(setSectionOpen, panel().$Id, name(), !open())}
      >
        <Show when={thread().path} fallback={<span class="min-w-0 truncate">Overview</span>}>
          {(path) => (
            <>
              <FileCodeCorner aria-hidden="true" class="size-3 shrink-0" />
              <span class="min-w-0 truncate font-mono">
                {thread().line === null ? path() : `${path()}:${thread().line}`}
              </span>
            </>
          )}
        </Show>
        <Show when={thread().isResolved}>
          <span class="inline-flex shrink-0 items-center gap-1 font-medium text-success-foreground">
            <CircleCheck aria-hidden="true" class="size-3" />
            Resolved
          </span>
        </Show>
        <Show when={dismissed()}>
          <span class="shrink-0 font-medium">Review dismissed</span>
        </Show>
        <Show when={thread().isOutdated}>
          <span class="shrink-0 font-medium">Outdated</span>
        </Show>
        <Show when={!open()}>
          <span class="shrink-0">
            · {actorLogin(props.item.Root.author)}
            {replies() > 0 ? ` · ${count(replies(), "reply", "replies")}` : ""}
          </span>
        </Show>
        <ChevronDown
          aria-hidden="true"
          class={`ml-auto size-3.5 shrink-0 transition-transform ${open() ? "rotate-180" : ""}`}
        />
      </button>
      <Show when={open()}>
        <CommentCard comment={props.item.Root} item={props.item} showPath={false} />
        <Show when={props.item.Replies.length > 0}>
          <div class="ml-2 space-y-1 border-l border-border/60 pl-3">
            <For each={props.item.Replies} keyed={(reply) => reply.id}>
              {(reply) => <CommentCard comment={reply()} item={null} showPath={false} />}
            </For>
          </div>
        </Show>
      </Show>
      <div class="px-2">
        <MoreReplies item={props.item} />
      </div>
    </div>
  );
}

function CommitRow(props: { commit: PullRequestCommit }) {
  const { panel, detail } = usePage();
  const dispatch = useDispatch();
  const url = () =>
    sourceControlClients.get(detail().provider).commitUrl?.({
      host: panel().Reference.Host,
      repository: detail().repository,
      sha: props.commit.oid,
      webUrl: sourceControlClients.parseChangeRequestUrl(detail().url)?.link.repositoryUrl,
    }) ?? null;
  const row = () => (
    <>
      <Marker actor={props.commit.authors?.[0]} icon={<GitCommitHorizontal class="size-3.5" />} />
      <div class="flex min-w-0 items-center gap-2.5 py-1.5">
        <div class="min-w-0 flex-1">
          <div
            class="truncate text-xs font-semibold text-foreground transition-colors group-hover:text-primary"
            dir={textDirection(props.commit.messageHeadline)}
          >
            {props.commit.messageHeadline || "Untitled commit"}
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-3xs text-muted-foreground">
            <code class="font-mono">{props.commit.oid.slice(0, 7)}</code>
            <RelativeTime at={props.commit.committedDate} />
          </div>
        </div>
        <span class="ml-auto shrink-0 text-3xs">
          <PullRequestDiffStat
            additions={props.commit.additions ?? 0}
            deletions={props.commit.deletions ?? 0}
          />
        </span>
      </div>
    </>
  );
  const label = () => `View commit ${props.commit.oid.slice(0, 7)}`;
  const look = `group block rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${ROW}`;
  return (
    <Switch fallback={<div class={ROW}>{row()}</div>}>
      <Match when={detail().capabilities.diff}>
        <button
          type="button"
          class={`w-full cursor-pointer text-left ${look}`}
          aria-label={label()}
          onClick={() => void dispatch(showCommit, panel().$Id, props.commit.oid)}
        >
          {row()}
        </button>
      </Match>
      <Match when={url()}>
        {(href) => (
          <a href={href()} target="_blank" rel="noopener" class={look} aria-label={label()}>
            {row()}
          </a>
        )}
      </Match>
    </Switch>
  );
}

function Verdict(props: { item: ICommentItem; outcome: IReviewOutcome; newestCommit: number }) {
  const { host, linked } = usePage();
  const comment = () => props.item.Root;
  const freshness = () => pullRequestReviewFreshness(comment(), props.newestCommit);
  const outdated = () => freshness() === "outdated";
  const body = () => visibleBody(comment().body);
  const isLinked = () => linked() === comment().id;
  return (
    <div
      data-linked={isLinked() ? "" : undefined}
      tabindex={isLinked() ? -1 : undefined}
      class={isLinked() ? `relative mb-5 ml-12 px-2 ${body() ? "pb-2" : ""} ${LINKED}` : ROW}
    >
      <Marker
        left={isLinked() ? "-left-12" : "left-0"}
        actor={comment().author}
        icon={
          freshness() === "historical" ? (
            <CircleCheck aria-hidden="true" class="size-3.5" />
          ) : (
            <OutcomeIcon outcome={props.outcome} class="size-3.5" />
          )
        }
        top="top-6"
      />
      <div class="flex min-w-0 flex-wrap items-center gap-2 py-1.5">
        <div class="min-w-0 flex-1">
          <h2 class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
            <ActorName actor={comment().author} />
            <span
              class={`font-medium lowercase ${freshness() === "current" ? outcomeTone(props.outcome) : "text-muted-foreground opacity-70"}`}
              data-tip={outdated() ? outcomeLabel(props.outcome, true) : undefined}
            >
              {freshness() === "historical" ? "Previously approved" : outcomeLabel(props.outcome)}
              <Show when={outdated()}>
                <span class="sr-only">, before the latest commits</span>
              </Show>
            </span>
          </h2>
          <div class="mt-0.5">
            <Meta at={comment().createdAt} path={comment().path} />
          </div>
        </div>
        <AddToChatButton item={props.item} />
        <Reactions comment={comment()} />
        <HostLink url={comment().url} />
      </div>
      <Show when={body()}>
        {(text) => (
          <div class="mt-3">
            <PullRequestMarkdown text={text()} host={host} />
          </div>
        )}
      </Show>
    </div>
  );
}

type ILifecycle = Extract<ITimelineEvent, { Kind: "opened" | "merged" | "closed" }>;

function Lifecycle(props: { event: ILifecycle }) {
  const { detail } = usePage();
  const label = () => {
    const { singular } = changeRequestTerms(detail().url);
    return `${singular.charAt(0).toUpperCase()}${singular.slice(1)} ${props.event.Kind}`;
  };
  return (
    <div class={ROW}>
      <Marker
        icon={
          <PullRequestGlyph
            look={props.event.Kind === "opened" ? "open" : props.event.Kind}
            class="size-3.5"
          />
        }
      />
      <div class="py-1.5 text-xs">
        <div class="flex flex-wrap items-center gap-1.5">
          <Show when={props.event.Actor}>{(actor) => <ActorName actor={actor()} />}</Show>
          <span class="font-semibold text-foreground">{label()}</span>
        </div>
        <div class="mt-0.5 text-2xs text-muted-foreground">
          <RelativeTime at={props.event.At} />
        </div>
      </div>
    </div>
  );
}

function EventRow(props: { event: ITimelineEvent; newestCommit: number }) {
  const as = <K extends ITimelineEvent["Kind"]>(kind: K) =>
    props.event.Kind === kind ? (props.event as Extract<ITimelineEvent, { Kind: K }>) : null;
  return (
    <Switch fallback={<Lifecycle event={props.event as ILifecycle} />}>
      <Match when={as("commit")}>{(event) => <CommitRow commit={event().Commit} />}</Match>
      <Match when={as("thread")}>{(event) => <ReviewThread item={event()} />}</Match>
      <Match when={as("comment")}>
        {(event) => (
          <Verdict
            item={event()}
            // Comments without a verdict are in groups.
            outcome={reviewOutcome(event().Root.reviewState)!}
            newestCommit={props.newestCommit}
          />
        )}
      </Match>
    </Switch>
  );
}

const LOADING_WIDTHS = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-2/5", "w-3/5"];

const TimelineLoading = () => (
  <div role="status" aria-label="Loading timeline" class="px-4 py-5">
    <div class="relative ml-2 border-l border-border/70 pl-5">
      <For each={LOADING_WIDTHS}>
        {(width) => (
          <div class="relative pb-5">
            <Skeleton shape="pill" class="absolute top-1 -left-[1.55rem] size-2" />
            <Skeleton class={`h-3.5 ${width}`} />
            <Skeleton class="mt-1.5 h-3 w-16" />
          </div>
        )}
      </For>
    </div>
  </div>
);

const ROWS = 60;
/** How far below the screen the next rows are added. */
const AHEAD = "1200px";
const LINKED_OFFSET = 16;

/** Reports once when it's nearly in view; the next rows mount another. */
function RowsEnd(props: { onNear: () => void }) {
  let element: HTMLDivElement | undefined;
  onSettled(() => {
    if (element === undefined) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) props.onNear();
      },
      { root: element.closest("[data-tab-scroller]"), rootMargin: AHEAD },
    );
    observer.observe(element);
    return () => observer.disconnect();
  });
  return (
    <div
      ref={(held) => {
        element = held;
      }}
      class="h-px"
    />
  );
}

function Rows(props: { onScroll: (scroller: HTMLElement) => void }) {
  const { panel, detail, linked, isLinked } = usePage();
  const activity = () => panel().Activity!;
  const order = () => panel().TimelineOrder;
  const rows = createMemo(() =>
    timelineRows(timelineEvents(detail(), activity(), order()), order()),
  );
  const newestCommit = createMemo(() => newestPullRequestCommitTime(activity().commits));
  const name = () => scrollName(panel(), `timeline:${order()}`);
  // A pull request can have thousands of events, so they're added as they come near. Coming back
  // to a place far down starts with all of them: how many reach it isn't known.
  const [near, setNear] = createSignal(
    untrack(() => (lastScroll(name()) > 0 ? Number.MAX_SAFE_INTEGER : ROWS)),
  );
  const linkedRow = createMemo(() =>
    rows().findIndex((row) => {
      if (row.Kind === "comments") return isLinked(row.Comments);
      const { Event: event } = row;
      return (event.Kind === "comment" || event.Kind === "thread") && isLinked([event]);
    }),
  );
  const limit = () => Math.max(near(), linkedRow() + 1);
  return (
    <TabScroller
      name={name()}
      class="scrollbar-gutter-both px-4"
      find={(_url, scroller) => {
        const node = scroller.querySelector<HTMLElement>("[data-linked]");
        return node && { Node: node, Offset: () => LINKED_OFFSET };
      }}
      onScroll={props.onScroll}
    >
      <Show when={panel().Place?.Asked === true && linked() === null}>
        <p role="status" class="pt-4 text-xs text-muted-foreground">
          The linked item is not in the loaded activity.
        </p>
      </Show>
      <div class="relative mx-auto w-full max-w-3xl py-5 before:absolute before:top-11 before:bottom-15 before:left-[15px] before:w-px before:bg-border/45">
        <For each={rows().slice(0, limit())} keyed={(row) => row.Id}>
          {(row) => (
            <Show
              when={row().Kind === "comments"}
              fallback={
                <EventRow
                  event={(row() as Extract<ReturnType<typeof row>, { Kind: "event" }>).Event}
                  newestCommit={newestCommit()}
                />
              }
            >
              <CommentGroup
                id={row().Id}
                comments={(row() as Extract<ReturnType<typeof row>, { Kind: "comments" }>).Comments}
              />
            </Show>
          )}
        </For>
        <Show when={rows().length > limit() ? limit() : null} keyed>
          {(held) => <RowsEnd onNear={() => setNear(held + ROWS)} />}
        </Show>
      </div>
    </TabScroller>
  );
}

export function PullRequestTimelineTab(props: { onScroll: (scroller: HTMLElement) => void }) {
  const { panel } = usePage();
  return (
    <Show
      when={panel().Activity !== null}
      fallback={
        <Show when={panel().ActivityError} fallback={<TimelineLoading />}>
          {(error) => <ActivityUnavailable error={error()} />}
        </Show>
      }
    >
      <Rows onScroll={props.onScroll} />
    </Show>
  );
}
