// What the pull request tab's Summary and Timeline share, from apps/web/src/components/pullRequest.
import {
  pullRequestReactionEmoji,
  pullRequestReactionName,
  pullRequestReactionTooltip,
} from "@t3tools/client-runtime/pull-request-reactions";
import type { PullRequestDetail, PullRequestReaction } from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  For,
  onSettled,
  Show,
  untrack,
  useContext,
} from "solid-js";
import { useDispatch, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { minute } from "./Infrastructure/clock";
import { isEditable } from "./keybindings";
import { addCommentToChat } from "./LinkedPullRequests";
import { type IPullRequestPanel, pullRequestKey, refreshPullRequest } from "./PullRequest";
import { commentRecord, pullRequestRecord } from "./pullRequestContext";
import {
  type IConversationItem,
  itemComments,
  type IThreadItem,
  linkedComment,
} from "./pullRequestConversation";
import { changeRequestTerms } from "./pullRequestLook";
import type { IHostMarkdown } from "./pullRequestMarkdown";
import { timestampFormat } from "./Settings";
import ThreadSession from "./ThreadSession";
import { fullTimestamp, relativeTimeAgo } from "./timestamps";
import { Button } from "./ui/Button";
import { RefreshIcon } from "./ui/RefreshIcon";
import { toastManager } from "./ui/toastStore";

export interface IPullRequestPage {
  panel: Accessor<IPullRequestPanel>;
  detail: Accessor<PullRequestDetail>;
  host: IHostMarkdown;
  addToChat: (item: IConversationItem) => void;
  /** The id of the comment the last link followed here names. */
  linked: Accessor<string | null>;
  /**
   * Names the fold that holds these: one a link points into gets a name of its own for each time
   * it's followed, so it opens again after being folded.
   */
  foldName: (name: string, items: readonly IConversationItem[]) => string;
  isLinked: (items: readonly IConversationItem[]) => boolean;
}

const PageContext = createContext<IPullRequestPage>();

export const usePage = () => useContext(PageContext);

export function PullRequestPage(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  host: IHostMarkdown;
  children: JSX.Element;
}) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  const linked = createMemo(() => {
    const { Place, Activity } = props.panel;
    return Place === null || Activity === null ? null : linkedComment(Place.Url, Activity);
  });
  const isLinked = (items: readonly IConversationItem[]) =>
    linked() !== null &&
    items.some((item) => itemComments(item).some((comment) => comment.id === linked()));
  const page: IPullRequestPage = {
    linked,
    isLinked,
    foldName: (name, items) => (isLinked(items) ? `${name}:${props.panel.Place?.Id}` : name),
    panel: () => props.panel,
    detail: () => props.detail,
    host: untrack(() => props.host),
    addToChat: (item) => {
      const activity = props.panel.Activity;
      const comment = activity && commentRecord(props.detail, activity, item);
      if (!comment) return;
      void dispatch(addCommentToChat, session, pullRequestRecord(props.detail), comment);
      toastManager.add({ type: "success", title: "Added to the composer" });
    },
  };
  return <PageContext value={page}>{props.children}</PageContext>;
}

export function RelativeTime(props: { at: string }) {
  const now = useSelect(minute, useProvider(Environment));
  return <time datetime={props.at}>{relativeTimeAgo(props.at, now())}</time>;
}

/** The time as a tooltip gives it: in full. */
export function useFullTime() {
  const format = useSelect(timestampFormat, useProvider(Environment));
  return (at: string) => fullTimestamp(at, format());
}

export function MoreReplies(props: { item: IThreadItem }) {
  return (
    <Show when={props.item.HasUnread}>
      <div class="flex flex-wrap items-baseline gap-2 py-1 text-xs text-muted-foreground">
        <span>
          {props.item.Unread > 0
            ? `${props.item.Unread} more ${props.item.Unread === 1 ? "reply" : "replies"}`
            : "More replies"}
        </span>
        <Show when={props.item.Url}>
          {(url) => (
            <a
              href={url()}
              target="_blank"
              rel="noopener"
              class="hover:text-foreground hover:underline"
            >
              View on host
            </a>
          )}
        </Show>
      </div>
    </Show>
  );
}

export function Reactions(props: { reactions: ReadonlyArray<PullRequestReaction> | undefined }) {
  return (
    <Show when={props.reactions?.length}>
      <span class="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1">
        <For each={props.reactions} keyed={(reaction) => reaction.content}>
          {(reaction) => (
            <span
              role="img"
              aria-label={`${pullRequestReactionName(reaction().content)}, ${reaction().count}`}
              data-tip={pullRequestReactionTooltip(reaction())}
              class={`inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs ${
                reaction().viewerHasReacted
                  ? "border-primary/60 bg-primary/10 text-foreground"
                  : "border-border/70 bg-muted/40 text-muted-foreground"
              }`}
            >
              <span>{pullRequestReactionEmoji(reaction().content)}</span>
              <span class="tabular-nums">{reaction().count}</span>
            </span>
          )}
        </For>
      </span>
    </Show>
  );
}

export function ActivityUnavailable(props: { error: string; compact?: boolean }) {
  const { panel, detail } = usePage();
  const dispatch = useDispatch();
  return (
    <div
      class={`flex flex-col items-center justify-center gap-2 text-center ${props.compact === true ? "py-3" : "min-h-48 px-4 py-10"}`}
    >
      <p class="text-sm font-medium text-foreground">
        Could not load {changeRequestTerms(detail().url).singular} activity
      </p>
      <p class="max-w-md text-xs text-muted-foreground">{props.error}</p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void dispatch(refreshPullRequest, panel().$Id)}
      >
        <RefreshIcon size="sm" />
        Retry
      </Button>
    </div>
  );
}

const scrolledTo = new Map<string, number>();

/** How far down a tab was left, for this page's life. */
export const lastScroll = (panel: IPullRequestPanel, tab: string): number =>
  scrolledTo.get(`${pullRequestKey(panel.Reference)}:${tab}`) ?? 0;

const SCROLL_INTENT = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

// Follows holdScrollTop and holdLinkedNodeInView in
// apps/web/src/components/pullRequest/holdLinkedNodeInView.ts.
/** Keeps the scroller where `align` puts it while its content loads, until the person scrolls. */
function holdScroll(scroller: HTMLElement, align: () => void, onStop?: () => void): () => void {
  const controller = new AbortController();
  const observer = new ResizeObserver(align);
  const stop = () => {
    observer.disconnect();
    controller.abort();
    onStop?.();
  };
  for (const child of scroller.children) observer.observe(child);
  for (const type of SCROLL_INTENT)
    scroller.addEventListener(type, stop, { passive: true, signal: controller.signal });
  align();
  return stop;
}

export interface IFoundPlace {
  Node: HTMLElement;
  /** How far below the scroller's top it goes. */
  Offset: () => number;
}

/** The last place each tab went to for a link, for this page's life. */
const wentTo = new Map<string, number>();

/** A tab's scroller, which comes back where it was left, or goes to the place a link names. */
export function TabScroller(props: {
  /** Names the position: the tab, and its order where that decides what's at a height. */
  name: string;
  class?: string;
  /** Finds the place a link names, once it's drawn. Fixed for the mount. */
  find: (url: string, scroller: HTMLElement) => IFoundPlace | null;
  onScroll: (scroller: HTMLElement) => void;
  children: JSX.Element;
}) {
  const { panel, detail } = usePage();
  let element: HTMLDivElement | undefined;
  let holding = false;
  let stop: (() => void) | undefined;
  let mounting = true;
  const find = untrack(() => props.find);
  const left = untrack(() => lastScroll(panel(), props.name));
  const awaited = () => {
    const { Place, $Id } = panel();
    return Place !== null && wentTo.get($Id) !== Place.Id ? { ...Place, Panel: $Id } : null;
  };
  createEffect(
    () => [panel().Place?.Id, panel().Activity, detail().body],
    () => {
      const scroller = element;
      if (scroller === undefined) return;
      const place = untrack(awaited);
      const back = mounting || holding ? left : 0;
      if (place === null && (back === 0 || holding)) return;
      mounting = false;
      stop?.();
      holding = back > 0;
      let found: IFoundPlace | null = null;
      stop = holdScroll(
        scroller,
        () => {
          if (found === null && place !== null) {
            // A fold that opens for the link draws what it holds later.
            found = find(place.Url, scroller);
            if (found !== null) {
              holding = false;
              wentTo.set(place.Panel, place.Id);
              if (!isEditable(document.activeElement)) found.Node.focus({ preventScroll: true });
            }
          }
          if (found === null) {
            if (back > 0) scroller.scrollTop = back;
          } else if (found.Node.isConnected) {
            const { top } = found.Node.getBoundingClientRect();
            scroller.scrollTop += top - scroller.getBoundingClientRect().top - found.Offset();
          }
        },
        () => {
          holding = false;
        },
      );
    },
  );
  onSettled(() => () => stop?.());
  return (
    <div
      ref={(held) => {
        element = held;
      }}
      data-tab-scroller
      tabindex={-1}
      class={`h-full overflow-y-auto overscroll-contain outline-none ${props.class ?? ""}`}
      onScroll={(event) => {
        const scroller = event.currentTarget;
        if (holding) return;
        scrolledTo.set(`${pullRequestKey(panel().Reference)}:${props.name}`, scroller.scrollTop);
        props.onScroll(scroller);
      }}
    >
      {props.children}
    </div>
  );
}
