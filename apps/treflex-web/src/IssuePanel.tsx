// Follows IssueDetailPanel.tsx and IssueDetailGhost.tsx in apps/web/src/components/issue.
import { issueEventSentence, issueWriteAccess } from "@t3tools/client-runtime/issue-presentation";
import { workflowRunsAboutIssue } from "@t3tools/client-runtime/workflows";
import {
  AuthSourceControlWriteScope,
  type IssueComment,
  type IssueDetail,
  type IssueEvent,
  type IssueEventReference,
  type IssueLinkedPullRequest,
  type IssueReaction,
  type IssueState,
  type IssueTrackerKind,
  type ProjectId,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { formatCount } from "@t3tools/shared/usageFormat";
import type { JSX } from "@solidjs/web";
import {
  createContext,
  createMemo,
  createSignal,
  flush,
  For,
  Match,
  Show,
  Switch,
  useContext,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { ChevronDown, CircleDot, ExternalLink, Tag, Users } from "./icons";
import type { IIssueReference } from "./Infrastructure/issues";
import type { IPullRequestReference } from "./Infrastructure/pullRequests";
import {
  type IIssuePanel,
  issueComments,
  issueKey,
  loadIssue,
  loadOlderComments,
  olderCursor,
  setIssueSectionOpen,
} from "./Issue";
import { IssueComposer } from "./IssueComposer";
import { issueStateLook, IssueStateIcon, trackerName } from "./issueLook";
import { IssueAssigneePicker, IssueLabelPicker } from "./IssuePickers";
import { IssueThreadLinks } from "./IssueThreadLinks";
import { cancelIssueEdit, editIssue, moveIssue, reactToIssue, saveIssueEdit } from "./IssueWriting";
import { openIssue } from "./LinkedIssues";
import { openPullRequest } from "./LinkedPullRequests";
import { isPlainClick } from "./Markdown";
import { CommentBody, PullRequestMarkdown } from "./PullRequestBody";
import { PullRequestEditButton, PullRequestEditor } from "./PullRequestField";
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
import { shownReactions } from "./pullRequestRules";
import ThreadSession from "./ThreadSession";
import { Alert, AlertDescription, AlertTitle } from "./ui/Alert";
import { Badge } from "./ui/Badge";
import { Button, buttonVariants } from "./ui/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/Empty";
import { Input } from "./ui/Input";
import { MenuItem, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Skeleton } from "./ui/Skeleton";
import { WorkflowRunsAboutItem } from "./WorkflowRunsAbout";

const META = "flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground";
const LINK = "underline-offset-2 hover:text-foreground hover:underline";

interface IIssueOpener {
  Issue: (reference: IIssueReference, url: string | null, displayKey: string) => void;
  PullRequest: (reference: IPullRequestReference, url: string | null) => void;
}

/** Where a `Threadless` issue opens what it names. Null leaves that to its web page. */
export const IssueOpener = createContext<IIssueOpener | null>(null);

function useThreadOpener(): IIssueOpener {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  return {
    Issue: (reference, url, displayKey) =>
      void dispatch(openIssue, session, reference, url, displayKey),
    PullRequest: (reference, url) => void dispatch(openPullRequest, session, reference, url, false),
  };
}

/** Opens what an issue names beside it, where there's a place for it. */
function useOpenBeside(panel: () => IIssuePanel) {
  const opener = useContext(Threadless) ? useContext(IssueOpener) : useThreadOpener();
  return (source: IssueEventReference) => (event: MouseEvent) => {
    if (opener === null || !isPlainClick(event)) return;
    event.preventDefault();
    const { ProjectId: Project, Host, Tracker } = panel().Reference;
    const { repository, number, url } = source;
    if (source.kind === "pull-request") {
      const reference = { ProjectId: Project, Host, Repository: repository, Number: number };
      opener.PullRequest(reference, url);
      return;
    }
    const reference = {
      ProjectId: Project,
      Tracker,
      Host,
      Scope: repository,
      Key: String(number),
    };
    opener.Issue(reference, url, `#${number}`);
  };
}

type IOpenBeside = ReturnType<typeof useOpenBeside>;

type IAccess = ReturnType<typeof issueWriteAccess>;

const StateLabel = (props: { state: IssueState }) => (
  <>
    <span aria-hidden="true" class="flex">
      <IssueStateIcon state={props.state} class="size-3.5 text-current" />
    </span>
    {props.state.name}
  </>
);

/** Where the issue stands, as a menu of its other states where the viewer can move it. */
function StateControl(props: { panel: IIssuePanel; detail: IssueDetail; access: IAccess }) {
  const dispatch = useDispatch();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  return (
    <Show
      when={props.access.states.length > 0}
      fallback={
        <span class="flex shrink-0 items-center gap-1 font-medium">
          <StateLabel state={props.detail.state} />
        </span>
      }
    >
      <Button
        size="xs"
        variant="outline"
        aria-label={`Issue state, ${props.detail.state.name}`}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        disabled={props.panel.Moving}
        onClick={(event) => setAnchor(event.currentTarget as HTMLElement)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        <StateLabel state={props.detail.state} />
        <ChevronDown aria-hidden="true" class="size-3" />
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="end" onClose={() => setAnchor(null)}>
            <For each={props.access.states} keyed={(state) => state.name}>
              {(state) => (
                <MenuItem onClick={() => void dispatch(moveIssue, props.panel.$Id, state().name)}>
                  <StateLabel state={state()} />
                </MenuItem>
              )}
            </For>
          </MenuPopup>
        )}
      </Presence>
    </Show>
  );
}

function Header(props: {
  panel: IIssuePanel;
  detail: IssueDetail;
  reference: IIssueReference;
  access: IAccess;
}) {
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
      <StateControl panel={props.panel} detail={props.detail} access={props.access} />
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

/** Reactions to the issue or a comment, or nothing where the tracker has none. */
function Reactions(props: {
  panel: IIssuePanel;
  /** The comment, or empty for the issue itself. */
  subject: string;
  reactions: ReadonlyArray<IssueReaction> | undefined;
  allowed: boolean;
}) {
  const dispatch = useDispatch();
  return (
    <Show when={props.reactions}>
      {(reactions) => (
        <ReactionBar
          reactions={shownReactions(reactions(), props.panel.Reacting[props.subject])}
          allowed={props.allowed}
          onToggle={(content, reacted) =>
            void dispatch(reactToIssue, props.panel.$Id, props.subject, content, reacted)
          }
        />
      )}
    </Show>
  );
}

function Title(props: { panel: IIssuePanel; detail: IssueDetail; editable: boolean }) {
  const dispatch = useDispatch();
  let button: HTMLButtonElement | undefined;
  let form: HTMLFormElement | undefined;
  let opened = false;
  const type = (text: string) => void dispatch(editIssue, props.panel.$Id, "title", text);
  // Saving turns the field off, which drops the focus to the page unless the person moved it.
  const focusIsHere = () =>
    document.activeElement === document.body || form?.contains(document.activeElement) === true;
  const close = (done: Promise<unknown>) =>
    void done.then(() => {
      const returns = focusIsHere();
      flush();
      if (returns) button?.focus({ preventScroll: true });
    });
  const cancel = () => close(dispatch(cancelIssueEdit, props.panel.$Id, "title"));
  return (
    <Show
      when={props.panel.Edits.title}
      fallback={
        <div class="group mt-1 flex min-w-0 items-center gap-1">
          <h2
            class="min-w-0 flex-1 text-base leading-snug font-semibold wrap-anywhere"
            dir={textDirection(props.detail.title)}
          >
            {props.detail.title}
          </h2>
          <Show when={props.editable}>
            <PullRequestEditButton
              ref={(element) => {
                button = element;
              }}
              label="Edit title"
              onClick={() => {
                opened = true;
                type(props.detail.title);
              }}
            />
          </Show>
        </div>
      }
    >
      {(held) => (
        <form
          ref={(element) => {
            form = element;
          }}
          class="mt-1 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            close(dispatch(saveIssueEdit, props.panel.$Id, "title"));
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }}
        >
          <Input
            ref={(element: HTMLInputElement) => {
              if (!opened) return;
              queueMicrotask(() => {
                element.focus({ preventScroll: true });
                element.setSelectionRange(element.value.length, element.value.length);
              });
            }}
            value={held().Text}
            dir={textDirection(held().Text) ?? "auto"}
            aria-label="Issue title"
            disabled={held().Saving}
            onInput={(event) => type(event.currentTarget.value)}
          />
          <Button type="submit" size="sm" disabled={held().Saving}>
            Save
          </Button>
          <Button size="sm" variant="outline" disabled={held().Saving} onClick={cancel}>
            Cancel
          </Button>
        </form>
      )}
    </Show>
  );
}

function Description(props: {
  panel: IIssuePanel;
  detail: IssueDetail;
  host: IHostMarkdown;
  access: IAccess;
}) {
  const dispatch = useDispatch();
  let button: HTMLButtonElement | undefined;
  let opened = false;
  const type = (text: string) => void dispatch(editIssue, props.panel.$Id, "body", text);
  return (
    <div class="flex flex-col gap-2">
      <Show
        when={props.panel.Edits.body}
        fallback={
          <div class="group flex items-start gap-1">
            <div class="min-w-0 flex-1">
              <PullRequestMarkdown
                text={
                  props.detail.body.trim() === "" ? "_No description provided._" : props.detail.body
                }
                host={props.host}
              />
            </div>
            <Show when={props.access.edit}>
              <PullRequestEditButton
                ref={(element) => {
                  button = element;
                }}
                label="Edit description"
                onClick={() => {
                  opened = true;
                  type(props.detail.body);
                }}
              />
            </Show>
          </div>
        }
      >
        {(held) => (
          <PullRequestEditor
            host={props.host}
            completions={null}
            allowEmpty
            text={held().Text}
            label="Issue description"
            saving={held().Saving}
            focused={opened}
            onChange={type}
            onSave={() => void dispatch(saveIssueEdit, props.panel.$Id, "body")}
            onCancel={() => {
              void dispatch(cancelIssueEdit, props.panel.$Id, "body").then(() => {
                flush();
                button?.focus({ preventScroll: true });
              });
            }}
          />
        )}
      </Show>
      <Reactions
        panel={props.panel}
        subject=""
        reactions={props.detail.reactions}
        allowed={props.access.react}
      />
    </div>
  );
}

function CommentCard(props: {
  panel: IIssuePanel;
  comment: IssueComment;
  issueUrl: string;
  host: IHostMarkdown;
  reactable: boolean;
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
      <Reactions
        panel={props.panel}
        subject={props.comment.id}
        reactions={props.comment.reactions}
        allowed={props.reactable}
      />
    </article>
  );
}

type IMoment = { Key: string; At: number; Comment: IssueComment | null; Event: IssueEvent | null };

function Activity(props: {
  panel: IIssuePanel;
  detail: IssueDetail;
  host: IHostMarkdown;
  reactable: boolean;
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
                  reactable={props.reactable}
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
  const access = createMemo(() =>
    issueWriteAccess(
      props.detail,
      sessionGrantsScope(environmentState().Session, AuthSourceControlWriteScope),
    ),
  );
  const refusal = (allowed: boolean, reason: string) =>
    allowed ? null : (access().blocked ?? reason);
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
    <div class="relative h-full min-h-0">
      <TabScroller
        name={`issue:${issueKey(props.panel.Reference)}`}
        class={props.detail.capabilities.comment ? "pb-32" : ""}
      >
        <div class="px-4 pb-1">
          <Header
            panel={props.panel}
            detail={props.detail}
            reference={reference()}
            access={access()}
          />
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
          <Title panel={props.panel} detail={props.detail} editable={access().edit} />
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
          <Description panel={props.panel} detail={props.detail} host={host} access={access()} />
        </Part>
        <div class="space-y-2 px-4 pb-3">
          <MetaRow icon={<Tag aria-hidden="true" class="size-3.5" />} label="Labels">
            <span class="flex min-w-0 flex-wrap items-center gap-1">
              <For each={props.detail.labels} keyed={(label) => label.name} fallback={<None />}>
                {(label) => <LabelChip label={label()} />}
              </For>
              <Show when={props.detail.capabilities.labels}>
                <IssueLabelPicker
                  panel={props.panel}
                  detail={props.detail}
                  refusal={refusal(
                    access().labels,
                    "Changing labels needs triage access on this tracker.",
                  )}
                />
              </Show>
            </span>
          </MetaRow>
          <MetaRow icon={<Users aria-hidden="true" class="size-3.5" />} label="Assignees">
            <span class="flex min-w-0 flex-wrap items-center gap-1.5">
              <For each={props.detail.assignees} keyed={(actor) => actor.login} fallback={<None />}>
                {(actor) => <ActorLabel actor={actor()} url={props.detail.url} />}
              </For>
              <Show when={props.detail.capabilities.assignees}>
                <IssueAssigneePicker
                  panel={props.panel}
                  detail={props.detail}
                  refusal={refusal(
                    access().assignees,
                    "Changing assignees needs triage access on this tracker.",
                  )}
                />
              </Show>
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
                  <PullRequestRow
                    link={link()}
                    scope={props.detail.scope}
                    openBeside={openBeside}
                  />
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
          <Activity
            panel={props.panel}
            detail={props.detail}
            host={host}
            reactable={access().react}
            openBeside={openBeside}
          />
        </Part>
      </TabScroller>
      <Show when={props.detail.capabilities.comment}>
        <IssueComposer
          panel={props.panel}
          detail={props.detail}
          refusal={refusal(access().comment, "You cannot comment here.")}
        />
      </Show>
    </div>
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
