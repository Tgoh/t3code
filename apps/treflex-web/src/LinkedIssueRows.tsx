// Follows apps/web/src/components/chat/ThreadDetailsIssueRows.tsx, and the issue parts of
// ThreadStatusIndicators.tsx beside it.
import type { PullRequestActor, ThreadIssueLink } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { formatCount } from "@t3tools/shared/usageFormat";
import { For, onSettled, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider, useResource, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { ChevronDown, ChevronUp, MessageSquare } from "./icons";
import { minute } from "./Infrastructure/clock";
import type { IIssueLook } from "./Infrastructure/issues";
import { IssueStateIcon, IssueTrackerIcon, trackerName } from "./issueLook";
import LinkedIssue, {
  followIssue,
  issueLinkKey,
  issueReference,
  openIssue,
  showAllIssues,
  threadIssues,
} from "./LinkedIssues";
import { isPlainClick } from "./Markdown";
import { ActorAvatar, actorLogin } from "./pullRequestLook";
import { LABEL, ROW } from "./threadDetailsStyles";
import ThreadSession from "./ThreadSession";
import { relativeTimeAgo } from "./timestamps";
import { hoverCard } from "./ui/Tooltip";

const HOVER_SHOWN = 8;
const AVATARS = 3;

/** The issue as its tracker has it now, or null until that's read. */
function useIssueLook(link: () => ThreadIssueLink): () => IIssueLook | null {
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const { EnvironmentId, Capabilities } = untrack(() => ({
    EnvironmentId: environmentState().EnvironmentId,
    Capabilities: environmentState().Replica.Config?.environment?.capabilities,
  }));
  const issue = useProvider(LinkedIssue, () => ({
    EnvironmentId,
    Reference: untrack(() => issueReference(link())),
    Summaries: Capabilities?.gitLabIssueSummaries === true,
  }));
  const issueState = useEntity(issue);
  onSettled(() => {
    if (Capabilities?.issues === true) void dispatch(followIssue, issue);
  });
  const look = useResource(() => issueState(), "LinkedIssue/Look");
  return () => look.value() ?? null;
}

const actorName = (actor: PullRequestActor) => actor.name || actor.login;

function Assignees(props: { assignees: ReadonlyArray<PullRequestActor> }) {
  const label = () => `Assignees: ${new Intl.ListFormat().format(props.assignees.map(actorName))}`;
  return (
    <Show when={props.assignees.length > 0}>
      <span
        role="img"
        aria-label={label()}
        data-tip={label()}
        class="flex shrink-0 items-center gap-1"
      >
        <span class="flex items-center -space-x-1">
          <For each={props.assignees.slice(0, AVATARS)} keyed={(actor) => actor.login}>
            {(actor) => <ActorAvatar actor={actor()} size="size-4 ring-1 ring-background" />}
          </For>
        </span>
        <Show when={props.assignees.length > AVATARS}>
          <span aria-hidden="true">+{props.assignees.length - AVATARS}</span>
        </Show>
      </span>
    </Show>
  );
}

function Comments(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span
        role="img"
        aria-label={`${props.count} ${props.count === 1 ? "comment" : "comments"}`}
        class="inline-flex shrink-0 items-center gap-0.5 tabular-nums"
      >
        <MessageSquare aria-hidden="true" class="size-3" />
        <span aria-hidden="true">{formatCount(props.count)}</span>
      </span>
    </Show>
  );
}

const Tracker = (props: { tracker: string }) => (
  <span role="img" aria-label={trackerName(props.tracker)} class="inline-flex shrink-0">
    <IssueTrackerIcon tracker={props.tracker} class="size-3" />
  </span>
);

function Lines(props: { link: ThreadIssueLink; look: IIssueLook | null }) {
  const now = useSelect(minute, useProvider(Environment));
  const title = () => props.look?.title ?? props.link.title;
  return (
    <>
      <IssueStateIcon state={props.look?.state ?? null} />
      <span class="min-w-0 flex-1">
        <span class="flex min-w-0 items-center gap-1.5">
          <span class="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            {props.link.displayKey}
          </span>
          <span class="min-w-0 truncate text-sm" dir={textDirection(title())}>
            {title()}
          </span>
          <span class="ml-auto flex shrink-0 items-center gap-1.5 text-2xs empty:hidden">
            <Assignees assignees={props.look?.assignees ?? []} />
            <Comments count={props.look?.commentCount ?? 0} />
          </span>
        </span>
        <span class="flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs text-muted-foreground">
          <Show when={props.look?.author}>
            {(author) => (
              <span class="flex min-w-0 shrink items-center gap-1.5">
                <ActorAvatar actor={author()} size="size-4" />
                <span class="truncate font-medium text-foreground">{actorLogin(author())}</span>
              </span>
            )}
          </Show>
          <Tracker tracker={props.link.tracker} />
          <span class="truncate">{props.link.scope}</span>
          <span class="ml-auto shrink-0 whitespace-nowrap tabular-nums">
            {relativeTimeAgo(props.look?.updatedAt ?? props.link.linkedAt, now())}
          </span>
        </span>
      </span>
    </>
  );
}

const linkLabel = (link: ThreadIssueLink, look: IIssueLook | null) =>
  `Issue ${link.displayKey}: ${look?.title ?? link.title}`;

/** A plain click opens the issue beside the thread; any other follows the link to its page. */
function useOpenIssue(link: () => ThreadIssueLink) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  return (event: MouseEvent) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    const { url, displayKey } = link();
    void dispatch(openIssue, session, issueReference(link()), url, displayKey);
  };
}

function PanelRow(props: { link: ThreadIssueLink }) {
  const openHere = useOpenIssue(() => props.link);
  return <IssueRow link={props.link} onClick={openHere} />;
}

export function IssueRow(props: { link: ThreadIssueLink; onClick: (event: MouseEvent) => void }) {
  const look = useIssueLook(() => props.link);
  return (
    <a
      onClick={(event) => props.onClick(event)}
      href={props.link.url}
      target="_blank"
      rel="noopener"
      aria-label={linkLabel(props.link, look())}
      class="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      <Lines link={props.link} look={look()} />
    </a>
  );
}

/** The thread's issues, at the top of its linked items. */
export function LinkedIssuesSection(props: { links: ReadonlyArray<ThreadIssueLink> }) {
  return (
    <section aria-label="Linked issues" class="flex flex-col">
      <h2 class="px-2 py-1 text-xs font-medium text-muted-foreground">Issues</h2>
      <For each={props.links} keyed={issueLinkKey}>
        {(link) => <PanelRow link={link()} />}
      </For>
    </section>
  );
}

function DetailsRow(props: { link: ThreadIssueLink }) {
  const look = useIssueLook(() => props.link);
  const openHere = useOpenIssue(() => props.link);
  const title = () => look()?.title ?? props.link.title;
  const Card = () => (
    <span class="flex w-72 max-w-full min-w-0 items-center gap-2 py-0.5">
      <Lines link={props.link} look={look()} />
    </span>
  );
  return (
    <div class="pb-1.5">
      <a
        ref={hoverCard(Card, {})}
        onClick={openHere}
        href={props.link.url}
        target="_blank"
        rel="noopener"
        aria-label={linkLabel(props.link, look())}
        data-tip=""
        data-tip-align="start"
        class={`${ROW} h-auto! min-h-8 items-start! pt-1.5!`}
      >
        <IssueStateIcon state={look()?.state ?? null} class="mt-px size-4" />
        <span
          class="line-clamp-2 min-w-0 flex-1 text-start leading-4.5 whitespace-normal"
          dir={textDirection(title())}
        >
          {title()}
        </span>
      </a>
      <div class="flex h-5 min-w-0 items-center gap-1.5 ps-9 pe-2.5 text-xs text-muted-foreground">
        <span aria-hidden="true" class="shrink-0 tabular-nums">
          {props.link.displayKey}
        </span>
        <Tracker tracker={props.link.tracker} />
        <Assignees assignees={look()?.assignees ?? []} />
        <Comments count={look()?.commentCount ?? 0} />
      </div>
    </div>
  );
}

/** The thread's issues in its details card: the first, and the rest once asked for. */
export function DetailsIssueRows() {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const links = useSelect(threadIssues, session);
  const dispatch = useDispatch();
  const all = () => sessionState().Panels.Details.AllIssues;
  return (
    <>
      <For each={all() ? links() : links().slice(0, 1)} keyed={issueLinkKey}>
        {(link) => <DetailsRow link={link()} />}
      </For>
      <Show when={links().length > 1}>
        <button
          type="button"
          class={`${ROW} text-muted-foreground`}
          aria-expanded={all() ? "true" : "false"}
          onClick={() => void dispatch(showAllIssues, session, !all())}
        >
          <Show when={all()} fallback={<ChevronDown aria-hidden="true" />}>
            <ChevronUp aria-hidden="true" />
          </Show>
          <span class={LABEL}>{all() ? "Show less" : `Show ${links().length - 1} more`}</span>
        </button>
      </Show>
    </>
  );
}

function HoverLine(props: { link: ThreadIssueLink }) {
  const look = useIssueLook(() => props.link);
  return (
    <li class="flex min-w-0 items-center gap-2">
      <IssueStateIcon state={look()?.state ?? null} class="size-3" />
      <span class="shrink-0 font-mono tabular-nums">{props.link.displayKey}</span>
      <span class="min-w-0 truncate text-foreground/75">{look()?.title ?? props.link.title}</span>
    </li>
  );
}

/** A thread's issues, in its hover card. */
export function IssueLines(props: { links: ReadonlyArray<ThreadIssueLink> }) {
  return (
    <>
      <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
        <For each={props.links.slice(0, HOVER_SHOWN)} keyed={issueLinkKey}>
          {(link) => <HoverLine link={link()} />}
        </For>
      </ul>
      <Show when={props.links.length > HOVER_SHOWN}>
        <div class="pt-1">+{props.links.length - HOVER_SHOWN} more</div>
      </Show>
    </>
  );
}
