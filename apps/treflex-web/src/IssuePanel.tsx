// Follows IssueDetailPanel.tsx and IssueDetailGhost.tsx in apps/web/src/components/issue.
import { issueEventSentence } from "@t3tools/client-runtime/issue-presentation";
import { workflowRunsAboutIssue } from "@t3tools/client-runtime/workflows";
import type {
  IssueComment,
  IssueDetail,
  IssueEvent,
  IssueEventReference,
  IssueLinkedPullRequest,
  IssueReaction,
  IssueTrackerKind,
  ProjectId,
} from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { formatCount } from "@t3tools/shared/usageFormat";
import type { JSX } from "@solidjs/web";
import { createMemo, For, Match, Show, Switch, useContext } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { CircleDot, ExternalLink, Tag, Users } from "./icons";
import type { IIssueReference } from "./Infrastructure/issues";
import {
  type IIssuePanel,
  issueComments,
  issueKey,
  loadIssue,
  loadOlderComments,
  olderCursor,
  setIssueSectionOpen,
} from "./Issue";
import { issueStateLook, IssueStateIcon, trackerName } from "./issueLook";
import { IssueThreadLinks } from "./IssueThreadLinks";
import { openIssue } from "./LinkedIssues";
import { openPullRequest } from "./LinkedPullRequests";
import { isPlainClick } from "./Markdown";
import { CommentBody, PullRequestMarkdown } from "./PullRequestBody";
import { ActorLabel, Dot, LabelChip, PullRequestIcon, pullRequestLook } from "./pullRequestLook";
import type { IHostMarkdown } from "./pullRequestMarkdown";
import {
  MetaRow,
  ReactionBar,
  RelativeTime,
  Section,
  TabScroller,
  Threadless,
  useFullTime,
} from "./PullRequestParts";
import ThreadSession from "./ThreadSession";
import { Alert, AlertDescription, AlertTitle } from "./ui/Alert";
import { Badge } from "./ui/Badge";
import { Button, buttonVariants } from "./ui/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/Empty";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Skeleton } from "./ui/Skeleton";
import { WorkflowRunsAboutItem } from "./WorkflowRunsAbout";

const META = "flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground";
const LINK = "underline-offset-2 hover:text-foreground hover:underline";

/** Opens what an issue names beside it, or null outside a thread, which leaves its web page. */
function useOpenBeside(panel: () => IIssuePanel) {
  const session = useContext(Threadless) ? null : useProvider(ThreadSession);
  const dispatch = useDispatch();
  return (source: IssueEventReference) => (event: MouseEvent) => {
    if (session === null || !isPlainClick(event)) return;
    event.preventDefault();
    const { ProjectId: Project, Host, Tracker } = panel().Reference;
    const { repository, number, url } = source;
    if (source.kind === "pull-request") {
      const reference = { ProjectId: Project, Host, Repository: repository, Number: number };
      void dispatch(openPullRequest, session, reference, url, false);
      return;
    }
    const reference = {
      ProjectId: Project,
      Tracker,
      Host,
      Scope: repository,
      Key: String(number),
    };
    void dispatch(openIssue, session, reference, url, `#${number}`);
  };
}

type IOpenBeside = ReturnType<typeof useOpenBeside>;

function Header(props: { panel: IIssuePanel; detail: IssueDetail; reference: IIssueReference }) {
  const dispatch = useDispatch();
  const loading = useInFlight(loadIssue, () => props.panel);
  const tone = () => issueStateLook(props.detail.state).Tone;
  return (
    <div class="flex h-7 min-w-0 items-center gap-1 text-sm sm:text-xs">
      <span class="min-w-0 truncate font-medium text-muted-foreground">{props.detail.scope}</span>
      <a
        href={props.detail.url}
        target="_blank"
        rel="noopener"
        class={`inline-flex shrink-0 items-center gap-0.5 font-medium underline-offset-2 hover:underline ${tone()}`}
        aria-label={`Open ${props.detail.displayKey} on ${trackerName(props.detail.tracker)}`}
      >
        {props.detail.displayKey}
        <ExternalLink aria-hidden="true" class="size-2.5" />
      </a>
      <span class="flex-1" />
      <span class="flex shrink-0 items-center gap-1 font-medium">
        <span aria-hidden="true" class="flex">
          <IssueStateIcon state={props.detail.state} class="size-3.5" />
        </span>
        {props.detail.state.name}
      </span>
      <IssueThreadLinks reference={props.reference} issue={props.detail} />
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Refresh issue"
        disabled={loading()}
        onClick={() => void dispatch(loadIssue, props.panel.$Id, true)}
      >
        <RefreshIcon size="sm" refreshing={loading()} />
      </Button>
    </div>
  );
}

function PullRequestRow(props: {
  link: IssueLinkedPullRequest;
  /** The issue's own repository, left off a pull request that lives in it. */
  scope: string;
  openBeside: IOpenBeside;
}) {
  const elsewhere = () => props.link.repository.toLowerCase() !== props.scope.toLowerCase();
  return (
    <a
      href={props.link.url}
      target="_blank"
      rel="noopener"
      class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent"
      onClick={(event) => props.openBeside({ ...props.link, kind: "pull-request" })(event)}
    >
      <PullRequestIcon look={pullRequestLook(props.link)} class="size-4" />
      <span class="min-w-0 flex-1 truncate text-sm" dir={textDirection(props.link.title)}>
        {props.link.title}
      </span>
      <span class="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <Show when={props.link.closesIssue}>
          <span>Closes this issue</span>
          <Dot />
        </Show>
        <span class="tabular-nums">
          {`${elsewhere() ? props.link.repository : ""}#${props.link.number}`}
        </span>
      </span>
    </a>
  );
}

/** The sentence for an event, with what it came from as a link where the tracker named one. */
function EventText(props: { event: IssueEvent; openBeside: IOpenBeside }) {
  const sentence = () => issueEventSentence(props.event);
  const source = () => {
    const { reference, detail } = props.event;
    const at = detail === null ? -1 : sentence().indexOf(detail);
    return reference === undefined || detail === null || at < 0
      ? null
      : { Reference: reference, Text: detail, At: at };
  };
  return (
    <span>
      <Show when={source()} fallback={sentence()}>
        {(held) => (
          <>
            {sentence().slice(0, held().At)}
            <a
              href={held().Reference.url}
              target="_blank"
              rel="noopener"
              class={`font-medium ${LINK}`}
              onClick={(event) => props.openBeside(held().Reference)(event)}
            >
              {held().Text}
            </a>
            {sentence().slice(held().At + held().Text.length)}
          </>
        )}
      </Show>
    </span>
  );
}

const ReadReactions = (props: { reactions: ReadonlyArray<IssueReaction> | undefined }) => (
  <ReactionBar reactions={props.reactions ?? []} allowed={false} onToggle={() => {}} />
);

function CommentCard(props: {
  panel: IIssuePanel;
  comment: IssueComment;
  issueUrl: string;
  host: IHostMarkdown;
}) {
  const dispatch = useDispatch();
  const fullTime = useFullTime();
  const name = () => `full:${props.comment.id}`;
  const internal = () => props.comment.internal === true;
  return (
    <article
      class={`flex flex-col gap-2 rounded-lg border p-3 ${internal() ? "border-warning/32 bg-warning-surface" : "border-border/60"}`}
    >
      <h3 class={META}>
        <ActorLabel actor={props.comment.author} url={props.issueUrl} />
        <Dot />
        <Show when={internal()}>
          <Badge size="sm" variant="warning">
            Internal note
          </Badge>
          <Dot />
        </Show>
        <span data-tip={fullTime(props.comment.createdAt)}>
          <Show when={props.comment.url} fallback={<RelativeTime at={props.comment.createdAt} />}>
            {(url) => (
              <a href={url()} target="_blank" rel="noopener" class={LINK}>
                <RelativeTime at={props.comment.createdAt} />
              </a>
            )}
          </Show>
        </span>
      </h3>
      <CommentBody
        text={props.comment.body}
        host={props.host}
        expanded={props.panel.Opened[name()] === true}
        onExpandedChange={(open) =>
          void dispatch(setIssueSectionOpen, props.panel.$Id, name(), open)
        }
      />
      <ReadReactions reactions={props.comment.reactions} />
    </article>
  );
}

type IMoment = { Key: string; At: number; Comment: IssueComment | null; Event: IssueEvent | null };

function Activity(props: {
  panel: IIssuePanel;
  detail: IssueDetail;
  host: IHostMarkdown;
  openBeside: IOpenBeside;
}) {
  const dispatch = useDispatch();
  const fullTime = useFullTime();
  const loadingOlder = useInFlight(loadOlderComments, () => props.panel);
  const loading = useInFlight(loadIssue, () => props.panel);
  const moments = createMemo(() =>
    [
      ...issueComments(props.panel).map((comment): IMoment => ({
        Key: `comment:${comment.id}`,
        At: Date.parse(comment.createdAt),
        Comment: comment,
        Event: null,
      })),
      ...props.detail.events.map((event): IMoment => ({
        Key: `event:${event.id}`,
        At: Date.parse(event.createdAt),
        Comment: null,
        Event: event,
      })),
    ].toSorted((one, other) => one.At - other.At),
  );
  return (
    <div class="flex flex-col gap-3">
      <Show when={olderCursor(props.panel) !== null}>
        <Button
          size="sm"
          variant="outline"
          class="self-start"
          disabled={loadingOlder() || loading()}
          onClick={() => void dispatch(loadOlderComments, props.panel.$Id)}
        >
          {loadingOlder() ? "Loading…" : "Load older comments"}
        </Button>
      </Show>
      <Switch>
        <Match when={props.detail.commentsUnavailable}>
          <p class="text-sm text-muted-foreground">Comments could not be loaded.</p>
        </Match>
        <Match when={moments().length === 0}>
          <p class="text-sm text-muted-foreground">Nothing has happened here yet.</p>
        </Match>
      </Switch>
      <For each={moments()} keyed={(moment) => moment.Key}>
        {(moment) => (
          <Switch>
            <Match when={moment().Comment}>
              {(comment) => (
                <CommentCard
                  panel={props.panel}
                  comment={comment()}
                  issueUrl={props.detail.url}
                  host={props.host}
                />
              )}
            </Match>
            <Match when={moment().Event}>
              {(event) => (
                <span class={`${META} px-1`}>
                  <ActorLabel actor={event().actor} url={props.detail.url} />
                  <Dot />
                  <EventText event={event()} openBeside={props.openBeside} />
                  <Dot />
                  <span class="shrink-0" data-tip={fullTime(event().createdAt)}>
                    <RelativeTime at={event().createdAt} />
                  </span>
                </span>
              )}
            </Match>
          </Switch>
        )}
      </For>
    </div>
  );
}

const None = () => <span class="text-muted-foreground">None</span>;

function Part(props: { panel: IIssuePanel; name: string; title: string; children: JSX.Element }) {
  const dispatch = useDispatch();
  return (
    <Section
      title={props.title}
      open={props.panel.Opened[props.name] ?? true}
      onOpenChange={(open) => void dispatch(setIssueSectionOpen, props.panel.$Id, props.name, open)}
    >
      {props.children}
    </Section>
  );
}

function Loaded(props: { panel: IIssuePanel; detail: IssueDetail }) {
  const environmentState = useEntity(useProvider(Environment));
  const fullTime = useFullTime();
  const loading = useInFlight(loadIssue, () => props.panel);
  const openBeside = useOpenBeside(() => props.panel);
  // A workflow's link can leave the host out, which the tracker's answer names.
  const reference = (): IIssueReference => ({
    ...props.panel.Reference,
    Host: props.panel.Reference.Host || props.detail.host,
  });
  const host: IHostMarkdown = {
    References: null,
    Emoji: false,
    Breaks: false,
    get Cwd() {
      const { ProjectId: Project } = props.panel.Reference;
      return environmentState().Replica.Shell.Projects[Project]?.workspaceRoot ?? "";
    },
    Repository: "",
  };
  return (
    <TabScroller name={`issue:${issueKey(props.panel.Reference)}`}>
      <div class="px-4 pb-1">
        <Header panel={props.panel} detail={props.detail} reference={reference()} />
        <Show when={loading() ? undefined : props.panel.Error}>
          {(error) => (
            <div class="mt-2">
              <Alert variant="error">
                <AlertTitle>Could not refresh this issue</AlertTitle>
                <AlertDescription>{error()}</AlertDescription>
              </Alert>
            </div>
          )}
        </Show>
        <h2
          class="mt-1 text-base leading-snug font-semibold wrap-anywhere"
          dir={textDirection(props.detail.title)}
        >
          {props.detail.title}
        </h2>
        <div class={`${META} mt-2 min-h-5`}>
          <ActorLabel actor={props.detail.author} url={props.detail.url} />
          <Dot />
          <span data-tip={fullTime(props.detail.createdAt)}>
            opened <RelativeTime at={props.detail.createdAt} />
          </span>
          <Show when={props.detail.closedAt}>
            {(at) => (
              <>
                <Dot />
                <span data-tip={fullTime(at())}>
                  closed <RelativeTime at={at()} />
                </span>
              </>
            )}
          </Show>
          <Show when={!props.detail.writable}>
            <Dot />
            <span>Read-only</span>
          </Show>
        </div>
        <WorkflowRunsAboutItem
          item={workflowRunsAboutIssue(
            {
              projectId: props.panel.Reference.ProjectId as ProjectId,
              tracker: props.panel.Reference.Tracker as IssueTrackerKind,
              host: props.panel.Reference.Host,
              scope: props.panel.Reference.Scope,
              key: props.panel.Reference.Key,
            },
            props.detail,
          )}
        />
      </div>
      <Part panel={props.panel} name="description" title="Description">
        <div class="flex flex-col gap-2">
          <PullRequestMarkdown
            text={
              props.detail.body.trim() === "" ? "_No description provided._" : props.detail.body
            }
            host={host}
          />
          <ReadReactions reactions={props.detail.reactions} />
        </div>
      </Part>
      <div class="space-y-2 px-4 pb-3">
        <MetaRow icon={<Tag aria-hidden="true" class="size-3.5" />} label="Labels">
          <span class="flex min-w-0 flex-wrap items-center gap-1">
            <For each={props.detail.labels} keyed={(label) => label.name} fallback={<None />}>
              {(label) => <LabelChip label={label()} />}
            </For>
          </span>
        </MetaRow>
        <MetaRow icon={<Users aria-hidden="true" class="size-3.5" />} label="Assignees">
          <span class="flex min-w-0 flex-wrap items-center gap-1.5">
            <For each={props.detail.assignees} keyed={(actor) => actor.login} fallback={<None />}>
              {(actor) => <ActorLabel actor={actor()} url={props.detail.url} />}
            </For>
          </span>
        </MetaRow>
      </div>
      <Show when={props.detail.linkedPullRequests.length > 0}>
        <Part panel={props.panel} name="linked" title="Linked pull requests">
          <div class="flex flex-col gap-1">
            <For
              each={props.detail.linkedPullRequests}
              keyed={(link) => `${link.repository}#${link.number}`}
            >
              {(link) => (
                <PullRequestRow link={link()} scope={props.detail.scope} openBeside={openBeside} />
              )}
            </For>
          </div>
        </Part>
      </Show>
      <Part
        panel={props.panel}
        name="activity"
        title={
          props.detail.commentCount > 0
            ? `Activity (${formatCount(props.detail.commentCount)})`
            : "Activity"
        }
      >
        <Activity panel={props.panel} detail={props.detail} host={host} openBeside={openBeside} />
      </Part>
    </TabScroller>
  );
}

const TEXT_WIDTHS = ["w-20", "w-full", "w-5/6", "w-2/3", "w-3/4"];

const LoadingIssue = () => (
  <div
    role="status"
    aria-label="Loading issue"
    class="flex h-full min-h-0 flex-col gap-4 overflow-hidden px-4 pt-3 pb-4"
  >
    <div class="flex h-7 items-center gap-2">
      <Skeleton shape="pill" class="size-4" />
      <Skeleton class="h-3 w-12" />
      <Skeleton class="h-3 w-32" />
    </div>
    <Skeleton class="h-5 w-3/4" />
    <Skeleton class="h-3 w-48" />
    <Skeleton class="h-3 w-32" />
    <div class="flex flex-col gap-2.5 rounded-lg border border-border/60 p-3">
      <For each={TEXT_WIDTHS}>{(width) => <Skeleton class={`h-3.5 ${width}`} />}</For>
    </div>
  </div>
);

function Unavailable(props: { panel: IIssuePanel }) {
  const dispatch = useDispatch();
  return (
    <Empty class="h-full min-h-0 overflow-y-auto">
      <EmptyMedia variant="icon">
        <CircleDot aria-hidden="true" />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>Could not load this issue</EmptyTitle>
        <EmptyDescription>{props.panel.Error}</EmptyDescription>
      </EmptyHeader>
      <div class="flex flex-wrap justify-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => void dispatch(loadIssue, props.panel.$Id, true)}
        >
          <RefreshIcon size="sm" />
          Retry
        </Button>
        <Show when={props.panel.Url}>
          {(url) => (
            <a
              href={url()}
              target="_blank"
              rel="noopener"
              class={buttonVariants({ size: "sm", variant: "outline" })}
            >
              <ExternalLink aria-hidden="true" class="size-3.5" />
              Open on {trackerName(props.panel.Reference.Tracker)}
            </a>
          )}
        </Show>
      </div>
    </Empty>
  );
}

/** An issue in the right panel, or over a workflow's run. */
export function IssuePanel(props: { panel: IIssuePanel }) {
  const loading = useInFlight(loadIssue, () => props.panel);
  return (
    <div class="min-h-0 flex-1 bg-background">
      <Show
        when={props.panel.Detail}
        fallback={
          <Show when={props.panel.Error !== undefined && !loading()} fallback={<LoadingIssue />}>
            <Unavailable panel={props.panel} />
          </Show>
        }
      >
        {(detail) => <Loaded panel={props.panel} detail={detail()} />}
      </Show>
    </div>
  );
}
