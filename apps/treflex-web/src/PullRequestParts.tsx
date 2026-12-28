// What the pull request tab's Summary and Timeline share, from apps/web/src/components/pullRequest.
import {
  PULL_REQUEST_REACTION_ORDER,
  pullRequestReactionEmoji,
  pullRequestReactionName,
  pullRequestReactionTooltip,
} from "@t3tools/client-runtime/pull-request-reactions";
import {
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  type PullRequestDetail,
  type PullRequestReaction,
  type PullRequestReactionContent,
  sessionGrantsScope,
} from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  createContext,
  createSignal,
  For,
  onSettled,
  Show,
  untrack,
  useContext,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import type { IEnvMode } from "./draftWorkspace";
import Environment from "./Environment";
import { minute } from "./Infrastructure/clock";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import { ChevronRight, SmilePlus } from "./icons";
import { addCommentToChat } from "./LinkedPullRequests";
import { type IPullRequestPanel, pullRequestKey, refreshPullRequest } from "./PullRequest";
import { commentRecord, pullRequestRecord } from "./pullRequestContext";
import type { IConversationItem, IThreadItem } from "./pullRequestConversation";
import {
  findingKey,
  fixFindingTask,
  type IFinding,
  type IPullRequestTask,
  resolveConflictsTask,
} from "./pullRequestHandoffs";
import { changeRequestTerms } from "./pullRequestLook";
import type { IHostMarkdown } from "./pullRequestMarkdown";
import type { ICompletions } from "./pullRequestMentions";
import { addPullRequestTask, fixFindings } from "./PullRequestTasks";
import { askInThread, startHandoff } from "./PullRequestThreads";
import { timestampFormat } from "./Settings";
import ThreadSession from "./ThreadSession";
import { fullTimestamp, relativeTimeAgo } from "./timestamps";
import { Button } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { toastManager } from "./ui/toastStore";

export interface IPullRequestPage {
  panel: Accessor<IPullRequestPanel>;
  detail: Accessor<PullRequestDetail>;
  host: IHostMarkdown;
  /** Whether this session may write to hosts. */
  allowed: Accessor<boolean>;
  /** What its text fields complete. */
  completions: Accessor<ICompletions>;
  /** Null outside a thread, which leaves no composer to add to. */
  addToChat: ((item: IConversationItem) => void) | null;
  work: IPullRequestWork;
}

/** Set to show a pull request where no thread is, such as over a workflow's run. */
export const Threadless = createContext(false);

/** The thread a pull request is shown in, or null where no thread is. */
export const usePullRequestThread = () =>
  useContext(Threadless) ? null : useProvider(ThreadSession);

/** Opens another pull request beside the one shown, where that isn't the thread's to do. */
export const PullRequestOpener = createContext<((reference: IPullRequestReference) => void) | null>(
  null,
);

/**
 * What can be asked of an agent about a pull request: in the thread that shows it, or in a new one
 * where no thread does, which gets a checkout first if the work changes code.
 */
export function usePullRequestWork(
  panel: Accessor<IPullRequestPanel>,
  detail: Accessor<PullRequestDetail>,
) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = usePullRequestThread();
  const dispatch = useDispatch();
  const fixing = session === null ? null : useInFlight(fixFindings, () => session);
  const granted = (scope: AuthEnvironmentScope) =>
    sessionGrantsScope(environmentState().Session, scope);
  const canCheckOut = (mode: IEnvMode) =>
    environmentState().Replica.Shell.Projects[detail().projectId] !== undefined &&
    granted(AuthSourceControlWriteScope) &&
    (mode === "local" || granted(AuthOrchestrationOperateScope));
  const startThread = (kind: string, mode: IEnvMode, task: IPullRequestTask | "findings" | null) =>
    void dispatch(startHandoff, environment, panel().$Id, kind, mode, task);
  return {
    session,
    /** The control whose work is still being prepared, or null. */
    running: () => (fixing === null ? panel().Handoff : fixing() ? "findings" : null),
    canCheckOut,
    canFix: () => session !== null || canCheckOut("worktree"),
    /** `keepGuide` opens the review guide beside the new thread, where it takes one. */
    ask: (task: IPullRequestTask, said: string, keepGuide = false) =>
      void (session === null
        ? dispatch(
            askInThread,
            environment,
            detail().projectId,
            task,
            said,
            keepGuide ? { Reference: { ...panel().Reference }, Url: detail().url } : null,
          )
        : dispatch(addPullRequestTask, session, task, said)),
    fix: (finding: IFinding) => {
      const task = fixFindingTask(detail(), finding, session === null);
      if (session === null) startThread(findingKey(finding), "worktree", task);
      else void dispatch(addPullRequestTask, session, task);
    },
    fixAll: () => {
      if (session === null) startThread("findings", "worktree", "findings");
      else void dispatch(fixFindings, session, panel().$Id);
    },
    resolveConflicts: () => {
      const task = resolveConflictsTask(detail(), session === null);
      if (session === null) startThread("conflicts", "worktree", task);
      else void dispatch(addPullRequestTask, session, task);
    },
    checkOut: (mode: IEnvMode) => startThread("checkout", mode, null),
  };
}

export type IPullRequestWork = ReturnType<typeof usePullRequestWork>;

const PageContext = createContext<IPullRequestPage>();

export const usePage = () => useContext(PageContext);

export function PullRequestPage(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  host: IHostMarkdown;
  allowed: boolean;
  children: JSX.Element;
}) {
  const work = usePullRequestWork(
    () => props.panel,
    () => props.detail,
  );
  const { session } = work;
  const dispatch = useDispatch();
  const page: IPullRequestPage = {
    panel: () => props.panel,
    detail: () => props.detail,
    host: untrack(() => props.host),
    allowed: () => props.allowed,
    completions: () => ({
      EnvironmentId: props.panel.EnvironmentId,
      ProjectId: props.panel.Reference.ProjectId,
      Support: props.detail.capabilities,
    }),
    work,
    addToChat:
      session === null
        ? null
        : (item) => {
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

export function MetaRow(props: { icon: JSX.Element; label: string; children: JSX.Element }) {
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

/** A part of a tab that folds under its heading. It has to be a direct child of the scroller. */
export function Section(props: {
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions?: JSX.Element;
  children: JSX.Element;
}) {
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
    props.onOpenChange(next);
  };
  return (
    <section
      ref={(element) => {
        section = element;
      }}
      aria-label={props.title}
    >
      <Collapsible open={props.open} onOpenChange={setOpen}>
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
              class={`size-3.5 text-muted-foreground/60 transition-transform ${props.open ? "rotate-90" : ""}`}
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

const PILL =
  "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** Reactions, which toggle, and a picker for the rest. */
export function ReactionBar(props: {
  reactions: ReadonlyArray<PullRequestReaction>;
  /** Whether the viewer may react. */
  allowed: boolean;
  /** Told whether the viewer now reacts with `content`. */
  onToggle: (content: PullRequestReactionContent, reacted: boolean) => void;
  class?: string;
}) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const reacted = (content: PullRequestReactionContent) =>
    props.reactions.find((reaction) => reaction.content === content)?.viewerHasReacted === true;
  const toggle = (content: PullRequestReactionContent) =>
    props.onToggle(content, !reacted(content));
  return (
    <Show when={props.reactions.length > 0 || props.allowed}>
      <span class={`flex max-w-full min-w-0 flex-wrap items-center gap-1 ${props.class ?? ""}`}>
        <For each={props.reactions} keyed={(reaction) => reaction.content}>
          {(reaction) => (
            <button
              type="button"
              aria-pressed={reaction().viewerHasReacted ? "true" : "false"}
              aria-label={`${pullRequestReactionName(reaction().content)}, ${reaction().count}`}
              data-tip={pullRequestReactionTooltip(reaction())}
              disabled={!props.allowed}
              class={`${PILL} ${
                reaction().viewerHasReacted
                  ? "border-primary/60 bg-primary/10 text-foreground"
                  : "border-border/70 bg-muted/40 text-muted-foreground"
              } ${props.allowed ? "cursor-pointer hover:border-primary/60" : "cursor-default"}`}
              onClick={() => toggle(reaction().content)}
            >
              <span aria-hidden="true">{pullRequestReactionEmoji(reaction().content)}</span>
              <span class="tabular-nums">{reaction().count}</span>
            </button>
          )}
        </For>
        <Show when={props.allowed}>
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

const scrolledTo = new Map<string, number>();

/** The name of a pull request tab's scroll position. */
export const scrollName = (panel: IPullRequestPanel, tab: string): string =>
  `${pullRequestKey(panel.Reference)}:${tab}`;

/** How far down a `TabScroller` was left, for this page's life. */
export const lastScroll = (name: string): number => scrolledTo.get(name) ?? 0;

const SCROLL_INTENT = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

// Follows holdScrollTop in apps/web/src/components/pullRequest/holdLinkedNodeInView.ts.
/** Keeps the scroller at `top` while the content that reached it loads, until the person scrolls. */
function holdScroll(scroller: HTMLElement, top: number, onStop: () => void): () => void {
  const controller = new AbortController();
  const observer = new ResizeObserver(() => {
    scroller.scrollTop = top;
  });
  const stop = () => {
    observer.disconnect();
    controller.abort();
    onStop();
  };
  for (const child of scroller.children) observer.observe(child);
  for (const type of SCROLL_INTENT)
    scroller.addEventListener(type, stop, { passive: true, signal: controller.signal });
  scroller.scrollTop = top;
  return stop;
}

/** A tab's scroller, which comes back where it was left. */
export function TabScroller(props: {
  /** Names the position among every scroller's: what's shown, the tab, and its order if it has one. */
  name: string;
  class?: string;
  onScroll?: (scroller: HTMLElement) => void;
  children: JSX.Element;
}) {
  let element: HTMLDivElement | undefined;
  let holding = false;
  onSettled(() => {
    const top = untrack(() => lastScroll(props.name));
    if (element === undefined || top === 0) return undefined;
    holding = true;
    return holdScroll(element, top, () => {
      holding = false;
    });
  });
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
        scrolledTo.set(props.name, scroller.scrollTop);
        props.onScroll?.(scroller);
      }}
    >
      {props.children}
    </div>
  );
}
