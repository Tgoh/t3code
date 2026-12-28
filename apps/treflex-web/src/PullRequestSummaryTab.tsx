// Follows apps/web/src/components/pullRequest/PullRequestSummaryTab.tsx.
import { isGitLabApprovalWithdrawal } from "@t3tools/client-runtime/pull-request-activity-filter";
import { canEditPullRequestChangeRequest } from "@t3tools/client-runtime/pull-request-editing";
import type { PullRequestComment } from "@t3tools/contracts";
import { setMarkdownTaskChecked } from "@t3tools/shared/markdownTaskEdits";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Match, Show, Switch, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import {
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  Hammer,
  ListFilter,
  MessageSquarePlus,
  Tag,
  Users,
} from "./icons";
import { setPreferences } from "./Preferences";
import {
  COMMENT_PAGE,
  refreshPullRequest,
  setPullRequestView,
  setSectionOpen,
} from "./PullRequest";
import { CommentBody, PullRequestMarkdown } from "./PullRequestBody";
import { checkLabel } from "./pullRequestChecks";
import { hasWords } from "./pullRequestContext";
import {
  commentCount,
  conversationItems,
  filterItems,
  type IConversationItem,
  type IThreadItem,
  reviewersOf,
  reviewOutcome,
  visibleBody,
} from "./pullRequestConversation";
import { Reactions, ResolveButton, useCommentEdit } from "./PullRequestCommentControls";
import { PullRequestEditButton, PullRequestEditor } from "./PullRequestField";
import { findingOf, isFailing } from "./pullRequestHandoffs";
import {
  ActorLabel,
  changeRequestTerms,
  CheckStatusIcon,
  LabelChip,
  OutcomeBadge,
  ReviewerAvatar,
  ReviewSignal,
} from "./pullRequestLook";
import { commentPreview } from "./pullRequestMarkdown";
import {
  ActivityUnavailable,
  MoreReplies,
  RelativeTime,
  TabScroller,
  useFullTime,
  usePage,
} from "./PullRequestParts";
import { LabelPicker, ReviewerPicker } from "./PullRequestPickers";
import { cancelEdit, editText, saveDescription } from "./PullRequestWriting";
import { Button } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import {
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Skeleton } from "./ui/Skeleton";
import { WorkflowRunsAbout } from "./WorkflowRunsAbout";

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function CommentIdentity(props: { comment: PullRequestComment }) {
  const { detail } = usePage();
  const fullTime = useFullTime();
  const time = () => <RelativeTime at={props.comment.createdAt} />;
  return (
    <h2 class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
      <ActorLabel actor={props.comment.author} url={detail().url} />
      <Show
        when={props.comment.url}
        fallback={
          <span class="text-muted-foreground" data-tip={fullTime(props.comment.createdAt)}>
            {time()}
          </span>
        }
      >
        {(url) => (
          <a
            href={url()}
            target="_blank"
            rel="noopener"
            class="text-muted-foreground hover:text-foreground hover:underline"
            data-tip={`${fullTime(props.comment.createdAt)} · Open comment on host`}
          >
            {time()}
          </a>
        )}
      </Show>
    </h2>
  );
}

const threadOf = (item: IConversationItem | null) => (item?.Kind === "thread" ? item.Thread : null);

function CommentLocation(props: { item: IConversationItem }) {
  const label = () => {
    const thread = threadOf(props.item);
    const path = thread?.path ?? props.item.Root.path;
    return path ? `${path}${thread?.line ? `:${thread.line}` : ""}` : null;
  };
  return (
    <Show when={label()}>
      {(held) => (
        <div class="mt-2 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span class="truncate font-mono" data-tip={held()}>
            {held()}
          </span>
          <Show when={threadOf(props.item)?.isOutdated}>
            <span class="shrink-0">Outdated</span>
          </Show>
        </div>
      )}
    </Show>
  );
}

function reviewStateLabel(state: string): string {
  const words = state.trim().toLowerCase().replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function AddToChatButton(props: { item: IConversationItem }) {
  const { addToChat } = usePage();
  return (
    <Show when={addToChat !== null && hasWords(props.item)}>
      <Button size="xs" variant="ghost" class="shrink-0" onClick={() => addToChat?.(props.item)}>
        <span class="inline-flex items-baseline gap-1">
          <MessageSquarePlus class="size-3 self-center" />
          <span>Add to chat</span>
        </span>
      </Button>
    </Show>
  );
}

/** A comment's text with its Edit button, or its editor. */
function EditableBody(props: { comment: PullRequestComment; class: string }) {
  const { panel, host } = usePage();
  const edit = useCommentEdit(() => props.comment);
  const body = () => visibleBody(props.comment.body);
  return (
    <Show when={body() !== null || edit.editable()}>
      <edit.Body class={props.class}>
        <div class={`flex items-start gap-1 ${props.class}`}>
          <div class="min-w-0 flex-1">
            <Show when={body()}>
              {(text) => (
                <CommentBody panel={panel()} id={props.comment.id} text={text()} host={host} />
              )}
            </Show>
          </div>
          <edit.Button />
        </div>
      </edit.Body>
    </Show>
  );
}

function CommentCard(props: {
  comment: PullRequestComment;
  /** What the comment heads; null for a reply. */
  item: IConversationItem | null;
}) {
  const { fix } = usePage();
  const outcome = () => reviewOutcome(props.comment.reviewState);
  return (
    <article class="group rounded-lg border border-border/60 bg-background [contain-intrinsic-block-size:auto_160px] [content-visibility:auto]">
      <div class="flex flex-wrap items-baseline gap-2 rounded-t-lg bg-muted/25 px-3 py-2.5">
        <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-2 text-xs text-muted-foreground">
          <CommentIdentity comment={props.comment} />
          <Show
            when={outcome()}
            fallback={
              <Show when={props.comment.reviewState}>
                {(state) => <span>{reviewStateLabel(state())}</span>}
              </Show>
            }
          >
            {(held) => (
              <OutcomeBadge
                outcome={held()}
                historical={props.comment.approvalConfirmed === false}
              />
            )}
          </Show>
        </div>
        <Show when={fix !== null && props.item && findingOf(props.item)}>
          {(finding) => (
            <Button size="xs" variant="ghost" class="shrink-0" onClick={() => fix?.(finding())}>
              <span class="inline-flex items-baseline gap-1">
                <Hammer class="size-3 self-center" />
                <span>Fix</span>
              </span>
            </Button>
          )}
        </Show>
        <Show when={props.item?.Kind === "thread" ? props.item : null}>
          {(thread) => <ResolveButton item={thread()} />}
        </Show>
        <Show when={props.item}>{(item) => <AddToChatButton item={item()} />}</Show>
        <Reactions comment={props.comment} />
      </div>
      <Show when={props.item}>
        {(item) => (
          <div class="px-3">
            <CommentLocation item={item()} />
          </div>
        )}
      </Show>
      <EditableBody class="px-3 py-3" comment={props.comment} />
    </article>
  );
}

const Replies = (props: { item: IThreadItem }) => (
  <Show when={props.item.Replies.length > 0}>
    <div class="ml-4 space-y-2 border-l-2 border-border/60 pl-3">
      <For each={props.item.Replies} keyed={(reply) => reply.id}>
        {(reply) => <CommentCard comment={reply()} item={null} />}
      </For>
    </div>
  </Show>
);

/** A settled conversation, folded to a line until it's opened. */
function SettledConversation(props: { item: IConversationItem }) {
  const { panel, detail } = usePage();
  const dispatch = useDispatch();
  const name = () => `settled:${props.item.Id}`;
  const open = () => panel().Opened[name()] === true;
  const thread = () => (props.item.Kind === "thread" ? props.item : null);
  const body = createMemo(() => visibleBody(props.item.Root.body));
  const replies = () => {
    const held = thread();
    return held === null ? 0 : held.Replies.length + held.Unread;
  };
  let status: HTMLElement | undefined;
  return (
    <Collapsible
      open={open()}
      onOpenChange={(next) => void dispatch(setSectionOpen, panel().$Id, name(), next)}
    >
      <article class="group rounded-lg border border-border/60 [contain-intrinsic-block-size:auto_44px] [content-visibility:auto]">
        <div class="p-3">
          <div class="flex flex-wrap items-baseline gap-2">
            <CommentIdentity comment={props.item.Root} />
            <Show when={replies() > 0}>
              <span class="shrink-0 py-1 text-xs text-muted-foreground">
                {plural(replies(), "reply", "replies")}
              </span>
            </Show>
            <Show when={open() ? thread() : null}>{(held) => <ResolveButton item={held()} />}</Show>
            <CollapsibleTrigger
              ref={(element) => {
                status = element;
              }}
              class="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {threadOf(props.item)?.isResolved ? "Resolved" : "Review dismissed"}
              <ChevronDown
                aria-hidden="true"
                class={`size-3.5 transition-transform ${open() ? "rotate-180" : ""}`}
              />
            </CollapsibleTrigger>
            <AddToChatButton item={props.item} />
            <Reactions comment={props.item.Root} />
          </div>
          <CommentLocation item={props.item} />
          <Show when={open() ? null : body()}>
            {(text) => (
              <button
                type="button"
                dir={markdownProseDirection(text())}
                class="mt-2 block w-full cursor-pointer truncate text-start text-xs text-muted-foreground hover:text-foreground"
                onClick={() => {
                  // This line goes once it's open, and would take the focus with it.
                  status?.focus({ preventScroll: true });
                  void dispatch(setSectionOpen, panel().$Id, name(), true);
                }}
              >
                {commentPreview(text(), detail().provider)}
              </button>
            )}
          </Show>
        </div>
        <CollapsiblePanel>
          <div class="px-3 pb-3">
            <EditableBody class="mt-2" comment={props.item.Root} />
            <Show when={thread()}>
              {(held) => (
                <div class="mt-3 empty:hidden">
                  <Replies item={held()} />
                </div>
              )}
            </Show>
          </div>
        </CollapsiblePanel>
        <Show when={thread()?.HasUnread ? thread() : null}>
          {(held) => (
            <div class="px-3 pb-3">
              <MoreReplies item={held()} />
            </div>
          )}
        </Show>
      </article>
    </Collapsible>
  );
}

function Conversation(props: { item: IConversationItem }) {
  const { detail } = usePage();
  const settled = () =>
    threadOf(props.item)?.isResolved === true ||
    (reviewOutcome(props.item.Root.reviewState) === "dismissed" &&
      !isGitLabApprovalWithdrawal(props.item.Root, detail().provider));
  return (
    <Show when={!settled()} fallback={<SettledConversation item={props.item} />}>
      <div class="space-y-2">
        <CommentCard comment={props.item.Root} item={props.item} />
        <Show when={props.item.Kind === "thread" ? props.item : null}>
          {(thread) => (
            <>
              <Replies item={thread()} />
              <MoreReplies item={thread()} />
            </>
          )}
        </Show>
      </div>
    </Show>
  );
}

function MetaRow(props: { icon: JSX.Element; label: string; children: JSX.Element }) {
  return (
    <div class="grid min-h-7 min-w-0 grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 text-xs sm:min-h-6">
      <span class="flex items-center gap-1.5 text-muted-foreground">
        {props.icon}
        {props.label}
      </span>
      <span class="min-w-0 text-foreground">{props.children}</span>
    </div>
  );
}

const STICKY_TOLERANCE = 1;

function Section(props: {
  title: string;
  name: string;
  defaultOpen?: boolean;
  actions?: JSX.Element;
  children: JSX.Element;
}) {
  const { panel } = usePage();
  const dispatch = useDispatch();
  const open = () => panel().Opened[props.name] ?? props.defaultOpen !== false;
  let section: HTMLElement | undefined;
  let heading: HTMLElement | undefined;
  const setOpen = (next: boolean) => {
    const scroller = section?.parentElement;
    if (!next && section && heading && scroller) {
      const top = scroller.getBoundingClientRect().top;
      const sectionTop = section.getBoundingClientRect().top;
      // Folding a section read from its middle leaves its heading where it was stuck.
      if (sectionTop < top && heading.getBoundingClientRect().top <= top + STICKY_TOLERANCE)
        scroller.scrollTop = Math.max(0, scroller.scrollTop + sectionTop - top);
    }
    void dispatch(
      setSectionOpen,
      panel().$Id,
      untrack(() => props.name),
      next,
    );
  };
  return (
    <section
      ref={(element) => {
        section = element;
      }}
      aria-label={props.title}
    >
      <Collapsible open={open()} onOpenChange={setOpen}>
        <div
          ref={(element) => {
            heading = element;
          }}
          class="sticky top-0 z-10 flex w-full items-center bg-background pr-4"
        >
          <CollapsibleTrigger class="flex min-w-0 flex-1 items-center gap-1.5 px-4 py-3 text-left text-xs font-medium text-muted-foreground hover:text-foreground">
            <span>{props.title}</span>
            <ChevronRight
              aria-hidden="true"
              class={`size-3.5 text-muted-foreground/60 transition-transform ${open() ? "rotate-90" : ""}`}
            />
          </CollapsibleTrigger>
          {props.actions}
        </div>
        <CollapsiblePanel>
          <div class="px-4 pb-4">{props.children}</div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

function Checks() {
  const { panel, detail, fix } = usePage();
  const dispatch = useDispatch();
  return (
    <Switch
      fallback={
        <For each={detail().checks}>
          {(check) => {
            const row = () => (
              <>
                <CheckStatusIcon status={check.status} />
                <span class="min-w-0 flex-1 wrap-anywhere" dir="auto">
                  {check.name}
                </span>
                <span class="shrink-0 text-muted-foreground">{checkLabel(check)}</span>
              </>
            );
            const look =
              "flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-2 text-left text-xs leading-5 [&>svg]:mt-0.5";
            return (
              <div class="flex items-center gap-2 rounded-md pr-1 hover:bg-accent/60">
                <Show when={check.url} fallback={<div class={look}>{row()}</div>}>
                  {(url) => (
                    <a href={url()} target="_blank" rel="noopener" class={look}>
                      {row()}
                    </a>
                  )}
                </Show>
                <Show when={fix !== null && isFailing(check)}>
                  <Button
                    size="xs"
                    variant="ghost"
                    class="shrink-0"
                    onClick={() => fix?.({ Kind: "check", Check: check })}
                  >
                    <Hammer class="size-3" />
                    Fix in this thread
                  </Button>
                </Show>
              </div>
            );
          }}
        </For>
      }
    >
      <Match when={panel().ChecksError !== undefined}>
        <div class="flex items-center gap-2 text-xs text-muted-foreground">
          <span>Check details are out of date.</span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void dispatch(refreshPullRequest, panel().$Id)}
          >
            Refresh
          </Button>
        </div>
      </Match>
      <Match when={detail().checks.length === 0}>
        <p class="text-xs text-muted-foreground">No checks reported.</p>
      </Match>
    </Switch>
  );
}

function FilterMenu(props: { hidden: number }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const filter = () => environmentState().Local.Preferences.PullRequestComments;
  const set = (patch: Partial<ReturnType<typeof filter>>) =>
    void dispatch(setPreferences, environment, {
      PullRequestComments: { Bots: filter().Bots, Resolved: filter().Resolved, ...patch },
    });
  return (
    <>
      <Button
        size="xs"
        variant="ghost-muted"
        aria-label="Filter comments"
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        onClick={(event) => setAnchor(event.currentTarget as HTMLElement)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        <ListFilter aria-hidden="true" class="size-3" />
        {props.hidden > 0 ? `${props.hidden} hidden` : "Filter"}
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="end" onClose={() => setAnchor(null)}>
            <MenuGroup>
              <MenuGroupLabel>Show</MenuGroupLabel>
              <MenuCheckboxItem
                checked={filter().Bots}
                onCheckedChange={(checked) => set({ Bots: checked })}
              >
                Bot comments
              </MenuCheckboxItem>
              <MenuCheckboxItem
                checked={filter().Resolved}
                onCheckedChange={(checked) => set({ Resolved: checked })}
              >
                Resolved or dismissed
              </MenuCheckboxItem>
            </MenuGroup>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

const LOADING_WIDTHS = ["w-2/5", "w-1/3", "w-1/4"];

const ConversationLoading = () => (
  <div role="status" aria-label="Loading conversation" class="space-y-4 py-2">
    <For each={LOADING_WIDTHS}>
      {(width) => (
        <div class="flex items-start gap-2">
          <Skeleton shape="pill" class="size-5 shrink-0" />
          <div class="flex-1 space-y-1.5">
            <Skeleton class={`h-3 ${width}`} />
            <Skeleton class="h-3 w-full" />
            <Skeleton class="h-3 w-3/4" />
          </div>
        </div>
      )}
    </For>
  </div>
);

function Comments() {
  const { panel, detail } = usePage();
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const items = createMemo(() => {
    const { Activity } = panel();
    return Activity === null ? [] : conversationItems(Activity);
  });
  const filtered = createMemo(() =>
    filterItems(
      items(),
      environmentState().Local.Preferences.PullRequestComments,
      detail().provider,
    ),
  );
  const total = createMemo(() => commentCount(items()));
  const hidden = createMemo(() => total() - commentCount(filtered()));
  const older = () => Math.max(0, filtered().length - panel().Shown);
  const newestFirst = () => panel().CommentOrder === "newest";
  const shown = createMemo(() => {
    const recent = filtered().slice(older());
    return newestFirst() ? recent.toReversed() : recent;
  });
  const show = (count: number) => void dispatch(setPullRequestView, panel().$Id, { Shown: count });
  const Older = () => (
    <Show when={older() > 0}>
      <Button
        size="sm"
        variant="outline"
        class="w-full"
        onClick={() => show(panel().Shown + COMMENT_PAGE)}
      >
        {`Show ${plural(Math.min(older(), COMMENT_PAGE), "older conversation")} (${older()} hidden)`}
      </Button>
    </Show>
  );
  const title = () => {
    const { Activity, ActivityError } = panel();
    if (Activity !== null) return `Comments (${Activity.commentCount})`;
    return ActivityError === undefined ? "Comments (…)" : "Comments";
  };
  return (
    <Section
      name="comments"
      title={title()}
      actions={
        <div class="flex shrink-0 items-center gap-1">
          <FilterMenu hidden={hidden()} />
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={newestFirst() ? "Show oldest comments first" : "Show newest comments first"}
            onClick={() =>
              void dispatch(setPullRequestView, panel().$Id, {
                CommentOrder: newestFirst() ? "oldest" : "newest",
              })
            }
          >
            <ArrowDownUp aria-hidden="true" class="size-3" />
            {newestFirst() ? "Newest first" : "Oldest first"}
          </Button>
        </div>
      }
    >
      <Show
        when={panel().Activity}
        fallback={
          <Show when={panel().ActivityError} fallback={<ConversationLoading />}>
            {(error) => <ActivityUnavailable compact error={error()} />}
          </Show>
        }
      >
        {(activity) => (
          <>
            <Show when={activity().commentsTruncated}>
              <p class="mb-2 rounded-md border border-warning/30 bg-warning-surface px-2 py-1.5 text-xs">
                This conversation is only partially loaded. {plural(total(), "comment")}{" "}
                {total() === 1 ? "is" : "are"} loaded; open it on the host to read the rest.
              </p>
            </Show>
            <Switch
              fallback={
                <div class="space-y-3">
                  <Show when={!newestFirst()}>
                    <Older />
                  </Show>
                  <For each={shown()} keyed={(item) => `${item.Kind}:${item.Id}`}>
                    {(item) => <Conversation item={item()} />}
                  </For>
                  <Show when={newestFirst()}>
                    <Older />
                  </Show>
                  <Show when={panel().Shown > COMMENT_PAGE}>
                    <Button
                      size="sm"
                      variant="ghost"
                      class="w-full"
                      onClick={() => show(COMMENT_PAGE)}
                    >
                      Show only {COMMENT_PAGE} recent conversations
                    </Button>
                  </Show>
                </div>
              }
            >
              <Match when={items().length === 0}>
                <p class="py-2 text-xs text-muted-foreground">No comments yet.</p>
              </Match>
              <Match when={filtered().length === 0}>
                <p class="py-2 text-xs text-muted-foreground">
                  {hidden() === 1
                    ? "The only comment is hidden by the filter."
                    : `All ${hidden()} comments are hidden by the filter.`}
                </p>
              </Match>
            </Switch>
          </>
        )}
      </Show>
    </Section>
  );
}

/** The description, with its boxes to tick and its editor where the host allows changing it. */
function Description() {
  const { panel, detail, host, allowed } = usePage();
  const dispatch = useDispatch();
  const edit = () => panel().Edits.description ?? null;
  const editable = () => allowed() && canEditPullRequestChangeRequest(detail());
  const term = () => changeRequestTerms(detail().url).singular;
  const type = (text: string) => void dispatch(editText, panel().$Id, "description", text);
  const save = (text: string) => void dispatch(saveDescription, panel().$Id, text);
  const tick = (marker: number, checked: boolean) => {
    const { body } = detail();
    const next = setMarkdownTaskChecked(body, marker, checked);
    if (next !== body) save(next);
  };
  let opened = false;
  return (
    <Show
      when={edit()}
      fallback={
        <div class="group flex items-start gap-1">
          <div class="min-w-0 flex-1">
            <PullRequestMarkdown
              text={detail().body.trim() === "" ? "_No description provided._" : detail().body}
              host={host}
              onTask={editable() ? tick : undefined}
            />
          </div>
          <Show when={editable()}>
            <PullRequestEditButton
              label="Edit description"
              onClick={() => {
                opened = true;
                type(detail().body);
              }}
            />
          </Show>
        </div>
      }
    >
      {(held) => (
        <PullRequestEditor
          allowEmpty
          text={held().Text}
          label={`${term().charAt(0).toUpperCase()}${term().slice(1)} description`}
          placeholder={`Describe this ${term()}`}
          saving={panel().NewBody !== null}
          focused={opened}
          onChange={type}
          onSave={() => save(held().Text)}
          onCancel={() => {
            opened = false;
            void dispatch(cancelEdit, panel().$Id, "description");
          }}
        />
      )}
    </Show>
  );
}

export function PullRequestSummaryTab(props: { onScroll: (scroller: HTMLElement) => void }) {
  const { panel, detail, allowed } = usePage();
  const reviewers = createMemo(() => {
    const { Activity } = panel();
    return reviewersOf(Activity?.reviewers ?? detail().reviewers, Activity);
  });
  return (
    <TabScroller name="summary" onScroll={props.onScroll}>
      <section class="space-y-2 px-4 pt-2.5 pb-1">
        <MetaRow icon={<Users class="size-3.5" />} label="Reviewers">
          <span class="flex min-w-0 flex-wrap items-center gap-1.5">
            <Show
              when={reviewers().length > 0}
              fallback={
                <Show when={!detail().reviewDecision}>
                  <span class="text-muted-foreground">
                    {panel().Activity === null && panel().ActivityError === undefined
                      ? "…"
                      : "None"}
                  </span>
                </Show>
              }
            >
              <span class="flex items-center -space-x-1">
                <For each={reviewers()}>{(reviewer) => <ReviewerAvatar reviewer={reviewer} />}</For>
              </span>
            </Show>
            <Show when={detail().reviewDecision}>
              {(decision) => <ReviewSignal decision={decision()} />}
            </Show>
            {/* Azure DevOps accepts reviewers but can't list who there is to ask. */}
            <Show
              when={
                allowed() &&
                detail().capabilities.reviewers.request &&
                detail().capabilities.reviewers.listCandidates
              }
            >
              <ReviewerPicker />
            </Show>
          </span>
        </MetaRow>
        <Show when={detail().labels.length > 0 || detail().capabilities.labels === true}>
          <MetaRow icon={<Tag class="size-3.5" />} label="Labels">
            <span class="flex min-w-0 flex-wrap items-center gap-1">
              <For
                each={detail().labels}
                fallback={<span class="text-muted-foreground">None</span>}
                keyed={(label) => label.name}
              >
                {(label) => <LabelChip label={label()} />}
              </For>
              <Show when={allowed() && detail().capabilities.labels === true}>
                <LabelPicker />
              </Show>
            </span>
          </MetaRow>
        </Show>
        <WorkflowRunsAbout reference={panel().Reference} url={detail().url} />
      </section>
      <Section name="description" title="Description">
        <Description />
      </Section>
      <Section name="checks" title="Checks" defaultOpen={false}>
        <Checks />
      </Section>
      <Comments />
    </TabScroller>
  );
}
