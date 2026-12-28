// Follows PullRequestDetailPanel.tsx, PullRequestDetailCrumbs.tsx, PullRequestDetailLayout.tsx,
// PullRequestCopyableCode.tsx, PullRequestBaseBranch.tsx, PullRequestChecksPopover.tsx and
// PullRequestsUnavailableState.tsx in apps/web/src/components/pullRequest.
import { canEditPullRequestChangeRequest } from "@t3tools/client-runtime/pull-request-editing";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  AuthOrchestrationOperateScope,
  type PullRequestDetail,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { Dynamic, type JSX } from "@solidjs/web";
import {
  createMemo,
  createSignal,
  flush,
  For,
  lazy,
  Loading as Suspended,
  Show,
  untrack,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment, { threadCommand } from "./Environment";
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  CircleDot,
  Copy,
  Ellipsis,
  ExternalLink,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  Hammer,
  Layers,
  Link,
  Link2,
  Lock,
  MessageCircleQuestion,
  MessageSquare,
  RefreshCw,
  ScrollText,
  TriangleAlert,
  Unlink2,
} from "./icons";
import { isLinkedHere, openPullRequests } from "./LinkedPullRequests";
import { linkPullRequest } from "./newThreadWorkspace";
import {
  type IPullRequestPanel,
  type IPullRequestTab,
  loadPullRequest,
  pullRequestKey,
  refreshPullRequest,
  setPullRequestView,
} from "./PullRequest";
import { artifactsUrl } from "./PullRequestArtifacts";
import { PullRequestArtifactsTab } from "./PullRequestArtifactsTab";
import { checkLabel, checksState, checksSummary, groupChecks } from "./pullRequestChecks";
import {
  ApproveWorkflowsButton,
  ClosingMenuItems,
  type IStanding,
  NewCommitsNotice,
  PullRequestHeaderActions,
  StateMenuItems,
  UpdateBranchButtons,
  usePullRequestStanding,
} from "./PullRequestControls";
import { PullRequestComposer } from "./PullRequestComposer";
import { reviewersOf } from "./pullRequestConversation";
import { PullRequestEditButton } from "./PullRequestField";
import { askTask, explainTask } from "./pullRequestHandoffs";
import {
  ActorLabel,
  changeRequestTerms,
  CheckStatusIcon,
  checksLook,
  Dot,
  lookTone,
  openOnHost,
  OutcomeIcon,
  PullRequestDiffStat,
  PullRequestGlyph,
  pullRequestLook,
  ReviewSignal,
} from "./pullRequestLook";
import { hostMarkdown } from "./pullRequestMarkdown";
import {
  type IPullRequestWork,
  lastScroll,
  PullRequestPage,
  RelativeTime,
  scrollName,
  type usePullRequestThread,
  usePullRequestWork,
} from "./PullRequestParts";
import { withUnsaved } from "./pullRequestRules";
import { PullRequestSummaryTab } from "./PullRequestSummaryTab";
import { QUESTION_ADDED } from "./PullRequestTasks";
import { PullRequestTimelineTab } from "./PullRequestTimelineTab";
import { cancelEdit, editText, saveTitle } from "./PullRequestWriting";
import { isWriting } from "./ReviewGuide";
import { writeGuide } from "./ReviewGuides";
import ThreadSession, { type IThreadSession } from "./ThreadSession";
import { Badge } from "./ui/Badge";
import { Button, buttonVariants } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/Empty";
import { Input } from "./ui/Input";
import { MenuItem, MenuPopup, MenuSeparator, openMenuFromKeys } from "./ui/Menu";
import { MiddleTruncate } from "./ui/MiddleTruncate";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Skeleton } from "./ui/Skeleton";
import { toastManager } from "./ui/toastStore";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

const PullRequestCodeTab = lazy(() => import("./PullRequestCodeTab"));
const ReviewGuideTab = lazy(() => import("./ReviewGuideTab"));

const TABS: { Value: IPullRequestTab; Label: string }[] = [
  { Value: "summary", Label: "Summary" },
  { Value: "guide", Label: "Guide" },
  { Value: "timeline", Label: "Timeline" },
  { Value: "code", Label: "Code" },
  { Value: "artifacts", Label: "Artifacts" },
];

const counted = (count: number, noun: string) =>
  `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

async function copy(text: string, what: string): Promise<boolean> {
  if (await copyText(text)) return true;
  toastManager.add({
    type: "error",
    title: `Failed to copy ${what}`,
    description: "Clipboard API unavailable.",
  });
  return false;
}

const COPIED_MS = 1600;

function CopyableCode(props: { value: string; what: string; class?: string }) {
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    if (!(await copy(props.value, props.what))) return;
    setCopied(true);
    clearTimeout(timer);
    timer = setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <button
      type="button"
      class={`relative grid w-fit max-w-full min-w-0 shrink cursor-pointer rounded px-1 py-0.5 text-left outline-none transition-colors hover:bg-accent/45 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 ${props.class ?? ""}`}
      aria-label={copied() ? `Copied ${props.what}` : `Copy ${props.what}`}
      data-tip={`${copied() ? "Copied" : `Copy ${props.what}`}: ${props.value}`}
      onClick={() => void run()}
    >
      <code
        class={`col-start-1 row-start-1 min-w-0 truncate transition-opacity duration-150 motion-reduce:transition-none ${copied() ? "opacity-0" : "opacity-100"}`}
      >
        {props.value}
      </code>
      <span
        aria-hidden="true"
        class={`col-start-1 row-start-1 truncate text-center transition-opacity duration-150 motion-reduce:transition-none ${copied() ? "opacity-100" : "opacity-0"}`}
      >
        Copied
      </span>
    </button>
  );
}

const CRUMBS =
  "col-start-1 row-start-1 flex min-w-0 items-center gap-1 text-sm text-muted-foreground transition-[opacity,transform] ease-out motion-reduce:transform-none motion-reduce:transition-none sm:text-xs";

function BackButton() {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  return (
    <Button
      size="icon-micro"
      variant="ghost-muted"
      class="-ml-1.5"
      aria-label="Back to this thread's pull requests"
      data-tip="Back to pull requests"
      onClick={() => void dispatch(openPullRequests, session)}
    >
      <ArrowLeft aria-hidden="true" class="size-3.5" />
    </Button>
  );
}

const NumberLink = (props: { detail: PullRequestDetail }) => (
  <a
    href={props.detail.url}
    target="_blank"
    rel="noopener"
    class={`inline-flex shrink-0 items-center gap-0.5 font-medium underline-offset-2 hover:underline ${lookTone(pullRequestLook(props.detail))}`}
    aria-label={`Open ${changeRequestTerms(props.detail.url).singular} #${props.detail.number} on host`}
    data-tip={openOnHost(props.detail.url)}
  >
    #{props.detail.number}
    <ExternalLink aria-hidden="true" class="size-2.5" />
  </a>
);

/** The repository and number, or the number and title once the title is scrolled away. */
function Crumbs(props: { panel: IPullRequestPanel; detail: PullRequestDetail; folded: boolean }) {
  const repositoryUrl = () =>
    sourceControlClients.parseChangeRequestUrl(props.detail.url)?.link.repositoryUrl ?? null;
  return (
    <div class="grid h-7 min-w-0 items-center overflow-hidden pl-4">
      <div
        inert={props.folded}
        class={`${CRUMBS} ${props.folded ? "pointer-events-none -translate-y-1 opacity-0 duration-100" : "translate-y-0 opacity-100 delay-50 duration-150"}`}
      >
        <Show when={props.panel.FromList}>
          <BackButton />
        </Show>
        <Show
          when={repositoryUrl()}
          fallback={<span class="min-w-0 truncate font-medium">{props.detail.repository}</span>}
        >
          {(url) => (
            <a
              href={url()}
              target="_blank"
              rel="noopener"
              class="min-w-0 truncate font-medium underline-offset-2 hover:text-foreground hover:underline"
              data-tip={`Open ${props.detail.repository} repository`}
            >
              {props.detail.repository}
            </a>
          )}
        </Show>
        <NumberLink detail={props.detail} />
      </div>
      <div
        inert={!props.folded}
        class={`${CRUMBS} ${props.folded ? "translate-y-0 opacity-100 delay-50 duration-150" : "pointer-events-none translate-y-1 opacity-0 duration-100"}`}
      >
        <Show when={props.panel.FromList}>
          <BackButton />
        </Show>
        <NumberLink detail={props.detail} />
        <span
          class="min-w-0 truncate font-medium text-foreground"
          dir={textDirection(props.detail.title)}
          data-tip={props.detail.title}
        >
          {props.detail.title}
        </span>
      </div>
    </div>
  );
}

function ThreadLinkItem(props: {
  session: NonNullable<ReturnType<typeof usePullRequestThread>>;
  detail: PullRequestDetail;
}) {
  const environment = useProvider(Environment);
  const thread = useEntity(props.session);
  const dispatch = useDispatch();
  const linked = useSelect(
    (held: IThreadSession) => isLinkedHere(held, props.detail.url),
    props.session,
  );
  const link = async () => {
    const refused = await dispatch(linkPullRequest, props.session, props.detail.url);
    if (refused === null) return;
    toastManager.add({
      type: "error",
      title: `Could not link the ${changeRequestTerms(props.detail.url).singular}`,
      description: refused,
    });
  };
  const unlink = () => {
    const { host, repository, number } = sourceControlClients.parseChangeRequestUrl(
      props.detail.url,
    )!.link;
    void dispatch(threadCommand, environment, thread().ThreadId, {
      Kind: "unlinkPullRequest",
      Host: host,
      Repository: repository,
      Number: number,
    });
  };
  return (
    <Show when={linked() !== null}>
      <MenuItem onClick={() => (linked() ? unlink() : void link())}>
        <Show when={linked()} fallback={<Link2 class="size-3.5" />}>
          <Unlink2 class="size-3.5" />
        </Show>
        {linked() ? "Unlink from this thread" : "Link to this thread"}
      </MenuItem>
    </Show>
  );
}

function useGuidesEnabled() {
  const environment = useEntity(useProvider(Environment));
  return () => environment().Replica.Config?.settings.reviewGuidesEnabled === true;
}

function GuideMenuItem(props: { panel: IPullRequestPanel; detail: PullRequestDetail }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const enabled = useGuidesEnabled();
  const guide = () => environmentState().Local.Guides[pullRequestKey(props.panel.Reference)];
  const writing = () => {
    const held = guide();
    return held !== undefined && isWriting(held);
  };
  const written = () => guide()?.Data?.guide != null;
  const write = () => {
    // A first guide has nothing on screen to say it's being written, so its tab says it.
    if (!written()) void dispatch(setPullRequestView, props.panel.$Id, { Tab: "guide" });
    void dispatch(writeGuide, environment, { ...props.panel.Reference }, props.detail.title);
  };
  return (
    <Show
      when={
        enabled() && sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope)
      }
    >
      <MenuItem disabled={writing()} onClick={write}>
        <ScrollText class="size-3.5" />
        {writing() ? "Writing guide..." : written() ? "Rewrite guide" : "Write guide"}
      </MenuItem>
    </Show>
  );
}

/** What can be asked of an agent about the pull request. */
function TaskMenuItems(props: { work: IPullRequestWork; detail: PullRequestDetail }) {
  const terms = () => changeRequestTerms(props.detail.url);
  const busy = () => props.work.running() !== null;
  return (
    <>
      <MenuItem
        disabled={busy()}
        onClick={() =>
          props.work.ask(
            askTask(props.detail),
            `The ${terms().singular} is in the composer. Type your question, then send.`,
          )
        }
      >
        <MessageCircleQuestion class="mt-1 size-3.5 shrink-0 self-start" />
        <span class="flex min-w-0 flex-col">
          <span>Ask a question</span>
          <span class="text-xs text-muted-foreground">
            {props.work.session === null
              ? `Opens a thread that knows which ${terms().singular} you mean.`
              : `Adds the ${terms().singular} to this thread's composer.`}
          </span>
        </span>
      </MenuItem>
      <MenuItem
        disabled={busy()}
        onClick={() => props.work.ask(explainTask(props.detail), QUESTION_ADDED)}
      >
        <BookOpen class="mt-1 size-3.5 shrink-0 self-start" />
        <span class="flex min-w-0 flex-col">
          <span>{`Explain this ${terms().shortLabel}`}</span>
          <span class="text-xs text-muted-foreground">
            A walk through the diff and what to read closely.
          </span>
        </span>
      </MenuItem>
      <MenuItem disabled={busy() || !props.work.canFix()} onClick={() => props.work.fixAll()}>
        <Hammer class="size-3.5" />
        {props.work.running() === "findings"
          ? "Preparing..."
          : `Fix findings in ${props.work.session === null ? "a" : "this"} thread`}
      </MenuItem>
    </>
  );
}

const CHECKOUTS = [
  {
    Mode: "worktree",
    Icon: GitBranch,
    Label: "In a separate worktree",
    About: "Its own folder and thread. Nothing you have open moves.",
  },
  {
    Mode: "local",
    Icon: FolderGit2,
    Label: "In this repository",
    About: "Switches the branch you are working in.",
  },
] as const;

function CheckoutMenu(props: { work: IPullRequestWork; detail: PullRequestDetail }) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const text = () => (props.work.running() === "checkout" ? "Checking out..." : "Check out");
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        aria-label={text()}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        data-tip={`Check out this ${changeRequestTerms(props.detail.url).singular}`}
        disabled={props.work.running() !== null || !props.work.canCheckOut("local")}
        onClick={(event) => setAnchor(event.currentTarget as HTMLElement)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        <GitBranch aria-hidden="true" class="size-3.5" />
        <span class="@max-[35rem]/pr-header:hidden">{text()}</span>
        <ChevronDown aria-hidden="true" class="size-3.5 text-muted-foreground" />
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="end" onClose={() => setAnchor(null)}>
            <For each={CHECKOUTS}>
              {({ Mode, Icon, Label, About }) => (
                <MenuItem
                  disabled={!props.work.canCheckOut(Mode)}
                  onClick={() => props.work.checkOut(Mode)}
                >
                  <Icon class="mt-1 size-3.5 shrink-0 self-start" />
                  <span class="flex min-w-0 flex-col">
                    <span>{Label}</span>
                    <span class="text-xs text-muted-foreground">{About}</span>
                  </span>
                </MenuItem>
              )}
            </For>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

function MoreMenu(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  standing: IStanding;
}) {
  const dispatch = useDispatch();
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const [deleting, setDeleting] = createSignal(false);
  const work = usePullRequestWork(
    () => props.panel,
    () => props.detail,
  );
  const { session } = work;
  const loading = useInFlight(loadPullRequest, () => props.panel);
  const terms = () => changeRequestTerms(props.detail.url).singular;
  return (
    <>
      {session === null && <CheckoutMenu work={work} detail={props.detail} />}
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={`More ${terms()} actions`}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        onClick={(event) => setAnchor(event.currentTarget as HTMLElement)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget as HTMLElement;
          openMenuFromKeys(event, () => setAnchor(trigger));
        }}
      >
        <Ellipsis aria-hidden="true" class="size-4" />
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="end" onClose={() => setAnchor(null)}>
            {session !== null && <ThreadLinkItem session={session} detail={props.detail} />}
            <MenuItem
              disabled={loading()}
              onClick={() => void dispatch(refreshPullRequest, props.panel.$Id)}
            >
              <RefreshCw class="size-3.5" />
              Refresh
            </MenuItem>
            <TaskMenuItems work={work} detail={props.detail} />
            <GuideMenuItem panel={props.panel} detail={props.detail} />
            <MenuSeparator />
            <StateMenuItems panel={props.panel} detail={props.detail} standing={props.standing} />
            <MenuItem onClick={() => window.open(props.detail.url, "_blank", "noopener")}>
              <ArrowUpRight class="size-3.5" />
              {openOnHost(props.detail.url)}
            </MenuItem>
            <MenuItem onClick={() => void copy(props.detail.url, "link")}>
              <Link class="size-3.5" />
              Copy link
            </MenuItem>
            <MenuItem onClick={() => void copy(`#${props.detail.number}`, "number")}>
              <Copy class="size-3.5" />
              {`Copy ${changeRequestTerms(props.detail.url).shortLabel} number`}
            </MenuItem>
            <ClosingMenuItems
              detail={props.detail}
              standing={props.standing}
              onDeleteBranch={() => setDeleting(true)}
            />
          </MenuPopup>
        )}
      </Presence>
      <Presence when={deleting()}>
        {() => (
          <ConfirmDialog
            question={`Delete branch ${props.detail.headBranch}?`}
            consequence={`This deletes ${props.detail.headBranch} from ${props.detail.headRepositoryNameWithOwner ?? props.detail.repository}. Local branches and worktrees are not changed.`}
            action="Delete branch"
            onConfirm={() => props.standing.act({ Action: "delete-branch" })}
            onClose={() => setDeleting(false)}
          />
        )}
      </Presence>
    </>
  );
}

// Follows resolveBaseFreshness in apps/web/src/components/pullRequest/pullRequestDetail.logic.ts.
function behindBase(detail: PullRequestDetail): string | null {
  if (detail.state !== "open" || detail.baseComparison !== "behind") return null;
  if (detail.mergeability !== "mergeable") return null;
  const by = detail.behindBy === undefined ? "" : ` by ${counted(detail.behindBy, "commit")}`;
  return `This branch is out-of-date with ${detail.baseBranch}${by}.`;
}

function BaseBranch(props: { detail: PullRequestDetail; standing: IStanding; iconClass: string }) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const behind = () => behindBase(props.detail);
  const name = () => (
    <>
      <Show when={props.standing.stacked()}>
        <Layers role="img" aria-label="Stacked pull request" class="size-3 shrink-0" />
      </Show>
      <code class="flex min-w-0">
        <MiddleTruncate value={props.detail.baseBranch} />
      </code>
    </>
  );
  return (
    <Show
      when={behind()}
      fallback={
        <span
          class="inline-flex max-w-[40%] min-w-0 shrink-0 items-center gap-1"
          data-tip={
            props.standing.stacked()
              ? `Stacked on ${props.detail.baseBranch}`
              : props.detail.baseBranch
          }
        >
          {name()}
        </span>
      }
    >
      {(summary) => (
        <>
          <button
            type="button"
            aria-label={summary()}
            class="inline-flex max-w-[40%] min-w-0 shrink-0 cursor-help items-center gap-1 rounded-sm text-warning-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={(event) => setAnchor(event.currentTarget)}
          >
            {name()}
            <TriangleAlert aria-hidden="true" class={`shrink-0 ${props.iconClass}`} />
          </button>
          <Presence when={anchor()}>
            {(held) => (
              <PopoverPopup
                anchor={held()}
                align="start"
                padding="compact"
                class="max-w-80"
                onClose={() => setAnchor(null)}
              >
                <p class="text-xs text-foreground">{summary()}</p>
                <p class="mt-0.5 text-xs text-muted-foreground">Changes can be cleanly merged.</p>
                <UpdateBranchButtons detail={props.detail} standing={props.standing} />
              </PopoverPopup>
            )}
          </Presence>
        </>
      )}
    </Show>
  );
}

const ReceivesFrom = (props: { class: string }) => (
  <ArrowLeft
    role="img"
    aria-label="receives changes from"
    class={`shrink-0 opacity-60 ${props.class}`}
  />
);

/** The title, which can be changed in place where the host allows it. */
function Title(props: { panel: IPullRequestPanel; detail: PullRequestDetail; allowed: boolean }) {
  const dispatch = useDispatch();
  const edit = () => props.panel.Edits.title ?? null;
  const name = () => {
    const { singular } = changeRequestTerms(props.detail.url);
    return `${singular.charAt(0).toUpperCase()}${singular.slice(1)} title`;
  };
  let button: HTMLButtonElement | undefined;
  let opened = false;
  const type = (text: string) => void dispatch(editText, props.panel.$Id, "title", text);
  const backToButton = (done: Promise<unknown>) =>
    void done.then(() => {
      flush();
      button?.focus({ preventScroll: true });
    });
  const cancel = () => backToButton(dispatch(cancelEdit, props.panel.$Id, "title"));
  // The new title shows at once, so the button is back before the host answers.
  const save = () => {
    void dispatch(saveTitle, props.panel.$Id);
    flush();
    button?.focus({ preventScroll: true });
  };
  return (
    <Show
      when={edit()}
      fallback={
        <div class="group flex min-h-7 min-w-0 items-center gap-1 sm:min-h-6">
          <h1
            class="line-clamp-2 min-w-0 flex-1 text-base leading-snug font-semibold wrap-anywhere"
            dir={textDirection(props.detail.title)}
            data-tip={props.detail.title}
          >
            {props.detail.title}
          </h1>
          <Show when={props.allowed && canEditPullRequestChangeRequest(props.detail)}>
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
        <div
          class="space-y-2"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }}
        >
          <Input
            ref={(element: HTMLInputElement) => {
              if (opened) queueMicrotask(() => element.focus({ preventScroll: true }));
            }}
            size="sm"
            value={held().Text}
            dir={textDirection(held().Text) ?? "auto"}
            aria-label={name()}
            onInput={(event) => type(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              save();
            }}
          />
          <div class="flex justify-end gap-2">
            <Button size="xs" variant="ghost" onClick={cancel}>
              Cancel
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={props.panel.NewTitle !== null || held().Text.trim() === ""}
              onClick={save}
            >
              Save
            </Button>
          </div>
        </div>
      )}
    </Show>
  );
}

function TitleBody(props: {
  panel: IPullRequestPanel;
  detail: PullRequestDetail;
  standing: IStanding;
}) {
  const checkout = () =>
    sourceControlClients.get(props.detail.provider).checkoutCommand({
      number: props.detail.number,
      headBranch: props.detail.headBranch,
      headRepositoryNameWithOwner: props.detail.headRepositoryNameWithOwner ?? null,
      repositoryUrl:
        sourceControlClients.parseChangeRequestUrl(props.detail.url)?.link.repositoryUrl ?? null,
    });
  return (
    <div class="mt-1 min-w-0 px-4 pb-4">
      <Title panel={props.panel} detail={props.detail} allowed={props.standing.allowed()} />
      <div class="mt-2 flex min-h-5 min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span class="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
          <ActorLabel actor={props.detail.author} url={props.detail.url} />
          <Dot />
          <span>
            updated <RelativeTime at={props.detail.updatedAt} />
          </span>
        </span>
        <Show when={checkout()} keyed>
          {(command) => (
            <CopyableCode value={command} what="checkout command" class="ml-auto font-mono" />
          )}
        </Show>
      </div>
      <div class="mt-4 flex min-h-5 min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span class="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-xs text-muted-foreground/70">
          <BaseBranch detail={props.detail} standing={props.standing} iconClass="size-3.5" />
          <ReceivesFrom class="size-3.5" />
          <Show when={props.detail.headBranch} keyed>
            {(branch) => <CopyableCode value={branch} what="branch name" />}
          </Show>
        </span>
        <span class="ml-auto inline-flex shrink-0 items-baseline justify-end gap-2">
          <span class="inline-flex min-w-16 items-baseline justify-end gap-1.5 tabular-nums">
            <FileDiff aria-hidden="true" class="size-3.5 self-center" />
            {counted(props.detail.changedFiles, "file")}
          </span>
          <PullRequestDiffStat
            additions={props.detail.additions}
            deletions={props.detail.deletions}
          />
        </span>
      </div>
    </div>
  );
}

const FoldedBody = (props: { detail: PullRequestDetail; standing: IStanding }) => (
  <div class="flex min-w-0 items-center gap-2 px-4 pt-1 pb-2 text-xs text-muted-foreground">
    <span class="flex min-w-0 shrink items-center gap-1.5 overflow-hidden">
      <ActorLabel actor={props.detail.author} url={props.detail.url} avatarOnly />
      <span class="shrink-0">
        <RelativeTime at={props.detail.updatedAt} />
      </span>
    </span>
    <span aria-hidden="true" class="h-3 w-px shrink-0 bg-border/70" />
    <span class="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-2xs text-muted-foreground/65">
      <BaseBranch detail={props.detail} standing={props.standing} iconClass="size-3" />
      <ReceivesFrom class="size-3" />
      <code class="flex min-w-0 flex-1" data-tip={props.detail.headBranch}>
        <MiddleTruncate value={props.detail.headBranch} />
      </code>
    </span>
    <span class="ml-auto inline-flex shrink-0 items-baseline justify-end gap-2 text-2xs">
      <span
        class="inline-flex items-baseline gap-1 tabular-nums"
        role="img"
        aria-label={counted(props.detail.changedFiles, "changed file")}
      >
        <FileDiff aria-hidden="true" class="size-3 self-center" />
        {props.detail.changedFiles.toLocaleString()}
      </span>
      <PullRequestDiffStat additions={props.detail.additions} deletions={props.detail.deletions} />
    </span>
  </div>
);

export function ChecksList(props: { detail: PullRequestDetail }) {
  const [all, setAll] = createSignal(false);
  const groups = createMemo(() => groupChecks(props.detail.checks));
  const folds = () => groups().Unfinished.length > 0 && groups().Finished.length > 0;
  const shown = () => [...groups().Unfinished, ...(all() || !folds() ? groups().Finished : [])];
  const linked = () => shown().some((check) => check.url !== null);
  return (
    <>
      <ul
        class={`grid max-h-64 gap-x-2 gap-y-1 overflow-y-auto overscroll-contain ${linked() ? "grid-cols-[auto_minmax(0,1fr)_auto_auto]" : "grid-cols-[auto_minmax(0,1fr)_auto]"}`}
      >
        <For each={shown()}>
          {(check) => (
            <li class="col-span-full grid grid-cols-subgrid items-center text-xs">
              <CheckStatusIcon status={check.status} />
              <span dir="auto" class="min-w-0 truncate" data-tip={check.description ?? check.name}>
                {check.name}
              </span>
              <span class="justify-self-end whitespace-nowrap text-muted-foreground">
                {checkLabel(check)}
              </span>
              <Show when={check.url}>
                {(url) => (
                  <a
                    href={url()}
                    target="_blank"
                    rel="noopener"
                    class="text-primary hover:underline"
                  >
                    Details
                  </a>
                )}
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show when={folds()}>
        <Button
          variant="ghost"
          size="xs"
          aria-expanded={all() ? "true" : "false"}
          onClick={() => setAll(!all())}
        >
          {all() ? "Show less" : "Show all"}
        </Button>
      </Show>
    </>
  );
}

function ChecksStatus(props: { panel: IPullRequestPanel; detail: PullRequestDetail }) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const state = () => checksState(props.detail.checks);
  const stale = () => props.panel.ChecksError !== undefined;
  const summary = () => (stale() ? null : checksSummary(props.detail.checks));
  return (
    <span class="ml-auto flex h-4 min-w-4 flex-1 flex-wrap content-start items-center justify-end gap-x-1.5 overflow-hidden text-xs text-muted-foreground">
      <Show when={state()} fallback={<CircleDot aria-hidden="true" class="size-3.5" />}>
        {(held) => (
          <>
            <button
              type="button"
              class="inline-flex shrink-0 cursor-pointer items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              aria-label={`Checks: ${checksLook(held()).Label}`}
              aria-haspopup="dialog"
              aria-expanded={anchor() === null ? "false" : "true"}
              onClick={(event) => setAnchor(event.currentTarget)}
            >
              <Dynamic
                component={checksLook(held()).Icon}
                aria-hidden="true"
                class={`size-3.5 ${checksLook(held()).Tone}`}
              />
            </button>
            <Presence when={anchor()}>
              {(trigger) => (
                <PopoverPopup
                  anchor={trigger()}
                  align="start"
                  width="md"
                  label="Checks"
                  collisionAvoidance={{ align: "shift" }}
                  onClose={() => setAnchor(null)}
                >
                  <p class="mb-2 text-sm font-medium">{checksLook(held()).Label}</p>
                  <Show
                    when={summary()}
                    fallback={
                      <p class="text-xs text-muted-foreground">
                        Check details are out of date. Refresh the pull request to update them.
                      </p>
                    }
                  >
                    {(text) => (
                      <>
                        <p class="mb-2 text-xs text-muted-foreground">{text()}</p>
                        <ChecksList detail={props.detail} />
                      </>
                    )}
                  </Show>
                </PopoverPopup>
              )}
            </Presence>
          </>
        )}
      </Show>
      <span class="whitespace-nowrap">{summary()}</span>
    </span>
  );
}

function TimelineCounts(props: { panel: IPullRequestPanel; detail: PullRequestDetail }) {
  const dispatch = useDispatch();
  const activity = () => props.panel.Activity;
  const shown = (count: number | undefined) =>
    count?.toLocaleString() ?? (props.panel.ActivityError === undefined ? "…" : "-");
  const label = (count: number | undefined, noun: string) =>
    count === undefined ? `${noun}s unavailable` : counted(count, noun);
  const approvals = createMemo(() => {
    const held = activity();
    // An unfinished history could miss a later verdict that took an approval back.
    if (held === null || (held.commentsTruncated && held.currentApprovers === undefined)) return 0;
    return reviewersOf([], held).filter(
      (reviewer) => reviewer.Outcome === "approved" && !reviewer.Outdated,
    ).length;
  });
  const newestFirst = () => props.panel.TimelineOrder === "newest";
  return (
    <div class="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
      <span
        class={`flex min-w-0 items-center gap-1.5 text-2xs whitespace-nowrap transition-opacity ${activity() === null ? "opacity-35" : ""}`}
      >
        <span
          class="inline-flex items-center gap-1"
          role="img"
          aria-label={label(activity()?.commentCount, "comment")}
        >
          <MessageSquare aria-hidden="true" class="size-3" />
          {shown(activity()?.commentCount)}
        </span>
        <Dot />
        <span
          class="inline-flex items-center gap-1"
          role="img"
          aria-label={label(activity()?.commits.length, "commit")}
        >
          <GitCommitHorizontal aria-hidden="true" class="size-3" />
          {shown(activity()?.commits.length)}
        </span>
        <Show
          when={props.detail.reviewDecision}
          fallback={
            <Show when={approvals() > 0}>
              <Dot />
              <span
                class="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-300/90"
                role="img"
                aria-label={counted(approvals(), "approval")}
              >
                <OutcomeIcon outcome="approved" class="size-3" />
                {approvals()}
              </span>
            </Show>
          }
        >
          {(decision) => (
            <>
              <Dot />
              <ReviewSignal decision={decision()} />
            </>
          )}
        </Show>
      </span>
      <Button
        size="xs"
        variant="ghost-muted"
        aria-label={newestFirst() ? "Show oldest activity first" : "Show newest activity first"}
        onClick={() =>
          void dispatch(setPullRequestView, props.panel.$Id, {
            TimelineOrder: newestFirst() ? "oldest" : "newest",
          })
        }
      >
        <ArrowDownUp aria-hidden="true" class="size-3" />
        {newestFirst() ? "Newest first" : "Oldest first"}
      </Button>
    </div>
  );
}

function Loading(props: { panel: IPullRequestPanel }) {
  return (
    <div
      role="status"
      aria-label="Loading pull request"
      class="flex h-full min-h-0 flex-col overflow-hidden bg-background"
    >
      <div class="shrink-0 border-b border-border/60">
        <div class="flex h-7 min-w-0 items-center gap-1 pl-4 text-xs text-muted-foreground">
          <Show when={props.panel.FromList}>
            <BackButton />
          </Show>
          <Skeleton class="h-3 w-24" />
          <span class="shrink-0">#{props.panel.Reference.Number}</span>
        </div>
        <div class="mt-1 px-4 pb-4">
          <Skeleton class="h-5 w-4/5 max-w-md" />
          <div class="mt-2 flex min-h-5 items-center gap-1.5">
            <Skeleton shape="pill" class="size-4" />
            <Skeleton class="h-3 w-14" />
            <Skeleton class="h-3 w-16" />
          </div>
          <div class="mt-4 flex min-h-5 items-center justify-between">
            <Skeleton class="h-3 w-2/5" />
            <Skeleton class="h-3 w-24" />
          </div>
        </div>
        <div class="flex items-center border-t border-border/60 px-4 py-2">
          <Skeleton shape="card" class="h-7 w-36" />
        </div>
      </div>
      <div class="space-y-3 px-4 py-4">
        <Skeleton class="h-3 w-1/3" />
        <Skeleton class="h-3 w-full" />
        <Skeleton class="h-3 w-5/6" />
        <Skeleton class="h-3 w-2/3" />
      </div>
    </div>
  );
}

function Unavailable(props: { panel: IPullRequestPanel }) {
  const dispatch = useDispatch();
  const loading = useInFlight(loadPullRequest, () => props.panel);
  const terms = () => changeRequestTerms(props.panel.Url ?? undefined);
  const title = () => {
    if (!props.panel.Missing) return "Could not load pull requests";
    const { singular } = terms();
    return `${singular.charAt(0).toUpperCase()}${singular.slice(1)} #${props.panel.Reference.Number} not found`;
  };
  return (
    <div class="flex h-full min-h-0 flex-col">
      <Show when={props.panel.FromList}>
        <div class="flex h-7 shrink-0 items-center pl-4">
          <BackButton />
        </div>
      </Show>
      <Empty class="min-h-0 overflow-y-auto">
        <EmptyMedia variant="icon">
          <PullRequestGlyph look="open" />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle>{title()}</EmptyTitle>
          <EmptyDescription>
            {props.panel.Missing
              ? `It may be an issue rather than a ${terms().singular}, or this account can't see it.`
              : props.panel.Error}
          </EmptyDescription>
        </EmptyHeader>
        <div class="flex flex-wrap justify-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={loading()}
            onClick={() => void dispatch(refreshPullRequest, props.panel.$Id)}
          >
            <RefreshIcon size="sm" refreshing={loading()} />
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
                {openOnHost(url())}
              </a>
            )}
          </Show>
        </div>
      </Empty>
    </div>
  );
}

const Pane = (props: { mounted: boolean; front: boolean; children: JSX.Element }) => (
  <Show when={props.mounted}>
    <div class={`absolute inset-0 ${props.front ? "" : "invisible"}`}>{props.children}</div>
  </Show>
);

/** Which tabs were left with their header folded, for this page's life. */
const foldedTabs = new Set<string>();

function Loaded(props: { panel: IPullRequestPanel; detail: PullRequestDetail }) {
  const dispatch = useDispatch();
  const standing = usePullRequestStanding(props);
  const guides = useGuidesEnabled();
  const tabs = createMemo(() =>
    TABS.filter(({ Value }) => {
      if (Value === "guide") return guides();
      if (Value === "code") return props.detail.capabilities.diff;
      return Value !== "artifacts" || artifactsUrl(props.detail) !== null;
    }),
  );
  // The pick is kept for a pull request that can show it.
  const tab = () =>
    tabs().some((held) => held.Value === props.panel.Tab) ? props.panel.Tab : "summary";
  const foldKey = (of: IPullRequestTab) => `${props.panel.$Id}:${of}`;
  const scrolled = (name: string) => lastScroll(scrollName(props.panel, name)) > 0;
  const [folds, setFolds] = createSignal(
    untrack(() => ({
      summary: foldedTabs.has(foldKey("summary")) && scrolled("summary"),
      timeline:
        foldedTabs.has(foldKey("timeline")) && scrolled(`timeline:${props.panel.TimelineOrder}`),
      guide: false,
      code: false,
      artifacts: false,
    })),
  );
  const folded = () => folds()[tab()];
  // A tab stays once it's been shown, so coming back to it finds it as it was.
  const [visited, setVisited] = createSignal<IPullRequestTab[]>(untrack(() => [tab()]));
  const mounted = (of: IPullRequestTab) => tab() === of || visited().includes(of);
  let body: HTMLElement | undefined;
  let row: HTMLElement | undefined;
  const onScroll = (of: IPullRequestTab, scroller: HTMLElement) => {
    if (of !== tab() || body === undefined || row === undefined) return;
    const top = scroller.scrollTop;
    const height = body.scrollHeight;
    const was = folds()[of];
    const next = was ? top >= 4 : top > height + 32;
    if (next === was) return;
    const rowHeight = row.scrollHeight;
    if (next) foldedTabs.add(foldKey(of));
    else foldedTabs.delete(foldKey(of));
    setFolds((held) => ({ ...held, [of]: next }));
    if (!next) return;
    // The scroller grew by what the header lost, which would jump the text under the reader.
    flush();
    scroller.scrollTop = top - (height - rowHeight);
  };
  return (
    <div class="relative flex h-full min-h-0 w-full flex-col bg-background">
      <div class="@container/pr-header grid min-w-0 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 border-b border-border/60">
        <Crumbs panel={props.panel} detail={props.detail} folded={folded()} />
        <div class="mr-4 flex h-7 shrink-0 items-center justify-end gap-1 select-none">
          <Show when={props.detail.visibility === "private"}>
            <Badge size="control" variant="outline">
              <span class="flex items-center gap-1 text-muted-foreground">
                <Lock class="size-3.5" />
                Private
              </span>
            </Badge>
          </Show>
          <PullRequestHeaderActions panel={props.panel} detail={props.detail} standing={standing} />
          <MoreMenu panel={props.panel} detail={props.detail} standing={standing} />
        </div>
        <div
          class={`col-span-2 grid ${folded() ? "grid-rows-[1fr]" : "grid-rows-[0fr] transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none"}`}
        >
          <div
            ref={(element) => {
              row = element;
            }}
            inert={!folded()}
            class={`min-h-0 overflow-hidden transition-[opacity,transform] ease-out motion-reduce:transform-none motion-reduce:transition-none ${folded() ? "translate-y-0 opacity-100 delay-50 duration-150" : "translate-y-1 opacity-0 duration-100"}`}
          >
            <FoldedBody detail={props.detail} standing={standing} />
          </div>
        </div>
        <div
          class={`col-span-2 grid ${folded() ? "grid-rows-[0fr]" : "grid-rows-[1fr] transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none"}`}
        >
          <div
            ref={(element) => {
              body = element;
            }}
            inert={folded()}
            class={`min-h-0 overflow-hidden transition-[opacity,transform] ease-out motion-reduce:transform-none motion-reduce:transition-none ${folded() ? "-translate-y-1 opacity-0 duration-100" : "translate-y-0 opacity-100 delay-50 duration-150"}`}
          >
            <TitleBody panel={props.panel} detail={props.detail} standing={standing} />
          </div>
        </div>
        <NewCommitsNotice panel={props.panel} detail={props.detail} />
        <nav
          class="col-span-2 flex min-w-0 flex-wrap items-center gap-2 border-t border-border/60 px-4 py-2"
          aria-label="Pull request tabs"
        >
          <ToggleGroup
            class="max-w-full shrink-0 flex-wrap"
            value={[tab()]}
            onValueChange={([next]) => {
              const picked = TABS.find((held) => held.Value === next);
              if (picked === undefined) return;
              setVisited((held) => [...new Set([...held, tab(), picked.Value])]);
              void dispatch(setPullRequestView, props.panel.$Id, { Tab: picked.Value });
            }}
          >
            <For each={tabs()}>{(held) => <Toggle value={held.Value}>{held.Label}</Toggle>}</For>
          </ToggleGroup>
          <Show
            when={tab() === "summary"}
            fallback={
              <Show when={tab() === "timeline"}>
                <TimelineCounts panel={props.panel} detail={props.detail} />
              </Show>
            }
          >
            <Show
              when={props.panel.ChecksError === undefined && standing.can("approve-workflows")}
              fallback={<ChecksStatus panel={props.panel} detail={props.detail} />}
            >
              <ApproveWorkflowsButton standing={standing} />
            </Show>
          </Show>
        </nav>
      </div>
      <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <PullRequestPage
          panel={props.panel}
          detail={props.detail}
          host={hostMarkdown(untrack(() => props.detail))}
          allowed={standing.allowed()}
        >
          <Pane mounted={mounted("summary")} front={tab() === "summary"}>
            <PullRequestSummaryTab onScroll={(scroller) => onScroll("summary", scroller)} />
          </Pane>
          <Pane mounted={guides() && mounted("guide")} front={tab() === "guide"}>
            <Suspended>
              <ReviewGuideTab front={tab() === "guide"} />
            </Suspended>
          </Pane>
          <Pane mounted={mounted("timeline")} front={tab() === "timeline"}>
            <PullRequestTimelineTab onScroll={(scroller) => onScroll("timeline", scroller)} />
          </Pane>
          <Pane mounted={mounted("code")} front={tab() === "code"}>
            <Suspended>
              <PullRequestCodeTab />
            </Suspended>
          </Pane>
          <Pane mounted={mounted("artifacts")} front={tab() === "artifacts"}>
            <PullRequestArtifactsTab />
          </Pane>
          <PullRequestComposer />
        </PullRequestPage>
      </div>
    </div>
  );
}

export function PullRequestPanel(props: { panel: IPullRequestPanel }) {
  const detail = createMemo(() => {
    const { Detail } = props.panel;
    return Detail === null ? null : withUnsaved(Detail, props.panel);
  });
  return (
    <div class="min-h-0 flex-1">
      <Show
        when={detail()}
        fallback={
          <Show
            when={props.panel.Missing || props.panel.Error !== undefined}
            fallback={<Loading panel={props.panel} />}
          >
            <Unavailable panel={props.panel} />
          </Show>
        }
      >
        {(held) => <Loaded panel={props.panel} detail={held()} />}
      </Show>
    </div>
  );
}
