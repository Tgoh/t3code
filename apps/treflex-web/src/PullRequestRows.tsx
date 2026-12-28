// Follows PullRequestRow.tsx, PullRequestListRow.tsx, PullRequestListGroups.tsx,
// PullRequestSpeedActions.tsx, PullRequestChecksPopover.tsx, PullRequestStackPopover.tsx and
// ChangeBreakdownGrid.tsx in apps/web/src/components/pullRequest.
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestChangeBreakdown, PullRequestLabel } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { mSource } from "gt-i18n";
import { Dynamic, type JSX } from "@solidjs/web";
import { createSignal, For, Match, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { copyText } from "./clipboard";
import {
  ArrowUpRight,
  Eye,
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestClosed,
  Layers,
  Link,
  Lock,
  PenLine,
  Search,
  TriangleAlert,
  Users,
} from "./icons";
import { pullRequestKey } from "./PullRequest";
import {
  ActorAvatar,
  actorLogin,
  actorName,
  changeRequestTerms,
  checksLook,
  LabelChip,
  lookLabel,
  lookTone,
  openOnHost,
  PullRequestDiffStat,
  PullRequestGlyph,
  PullRequestIcon,
  pullRequestLook,
  reviewLook,
} from "./pullRequestLook";
import { ChecksList } from "./PullRequestPanel";
import { RelativeTime } from "./PullRequestParts";
import { type IPeek, type IPeekKind, peekPull, PullRequestPeeks } from "./pullRequestPeeks";
import { referenceOf } from "./PullRequestsActions";
import { StackLayers } from "./PullRequestStackMenu";
import type { IPullsRow, IPullsShown } from "./pullsLogic";
import { isShiftOnly } from "./shiftHeld";
import { SourceControlIcon } from "./sourceControlIcon";
import {
  type PullRequestGroupKey,
  type PullRequestQuickAction,
  pullRequestQuickActions,
} from "./stockPullRequests";
import { Button } from "./ui/Button";
import type { IAnchor } from "./ui/floating";
import { MenuGroup, MenuGroupLabel, MenuItem, MenuPopup } from "./ui/Menu";
import { ADDED_TEXT, REMOVED_TEXT } from "./ui/notes";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";
import { toastManager } from "./ui/toastStore";
import { hoverCard } from "./ui/Tooltip";

const SEPARATOR = "h-px shrink-0 bg-border forced-colors:bg-[GrayText]";

const PEEK_TRIGGER = "inline-flex cursor-pointer items-center gap-1";

type IEntry = EnvironmentPullRequestEntry;

/** What a row's part opens: its checks or its stack, against the part itself. */
interface IOpenPeek {
  Kind: Extract<IPeekKind, "Checks" | "Stacks">;
  Anchor: HTMLElement;
}

/** A button within the row's own button, which mustn't press that one too. */
function PeekTrigger(props: {
  open: boolean;
  popup: "dialog" | "menu";
  class: string;
  label?: string;
  tip?: string;
  onOpen: (anchor: HTMLElement) => void;
  children: JSX.Element;
}) {
  return (
    <span
      role="button"
      tabindex={0}
      aria-haspopup={props.popup}
      aria-expanded={props.open ? "true" : "false"}
      aria-label={props.label}
      data-tip={props.tip}
      class={`${PEEK_TRIGGER} ${props.class}`}
      onClick={(event) => {
        event.stopPropagation();
        props.onOpen(event.currentTarget);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        props.onOpen(event.currentTarget);
      }}
    >
      {props.children}
    </span>
  );
}

const conflictOf = ({ state, mergeability, baseBranch }: IEntry): string | null => {
  if (state !== "open" || mergeability !== "conflicting") return null;
  return baseBranch ? `Conflicts with ${baseBranch}` : "Has conflicts";
};

interface IRowStatus {
  Label: string;
  Icon: typeof Eye;
  Tone: string;
  /** Pressing it shows the checks. */
  Checks?: boolean;
  Tip?: string;
}

/** What an open pull request waits on. A draft's conflict comes before its being a draft. */
function statusOf(entry: IEntry): IRowStatus | null {
  if (entry.state !== "open") return null;
  const { checksState, reviewDecision } = entry;
  const checks = (Label: string): IRowStatus | null =>
    checksState === undefined ? null : { ...checksLook(checksState), Label, Checks: true };
  if (checksState === "failing") return checks("Checks failing");
  const conflict = conflictOf(entry);
  if (conflict !== null)
    return { Label: conflict, Tip: conflict, Icon: TriangleAlert, Tone: "text-destructive" };
  const review = reviewDecision === undefined ? null : reviewLook(reviewDecision);
  if (review !== null && reviewDecision === "changes-requested") return review;
  if (entry.isDraft) {
    return {
      Label: lookLabel("draft"),
      Icon: (props) => <PullRequestGlyph look="draft" class={props.class as string} />,
      Tone: lookTone("draft"),
    };
  }
  if (entry.viewerReviewRequested) return { Label: "Your review", Icon: Eye, Tone: "" };
  if (checksState === "pending") return checks("Checks running");
  if (review !== null && reviewDecision === "review-required")
    return { ...review, Label: "Review required" };
  if (review !== null && reviewDecision === "approved") return checks("Ready to merge") ?? review;
  return checks("Checks passing");
}

function RowStatus(props: {
  status: IRowStatus;
  open: boolean;
  onOpen: (anchor: HTMLElement) => void;
}) {
  const words = () => (
    <>
      <Dynamic
        component={props.status.Icon}
        aria-hidden="true"
        class={`size-3 shrink-0 ${props.status.Tone}`}
      />
      <span class="truncate">{props.status.Label}</span>
    </>
  );
  return (
    <Show
      when={props.status.Checks}
      fallback={
        <span class="flex min-w-0 items-center gap-1" data-tip={props.status.Tip}>
          {words()}
        </span>
      }
    >
      <PeekTrigger open={props.open} popup="dialog" class="min-w-0 shrink" onOpen={props.onOpen}>
        {words()}
      </PeekTrigger>
    </Show>
  );
}

type IBreakdown = NonNullable<PullRequestChangeBreakdown>;

const BREAKDOWN: [keyof IBreakdown, string][] = [
  ["code", "Code"],
  ["tests", "Tests"],
  ["mocks", "Mocks"],
  ["generated", "Generated"],
  ["docs", "Docs"],
];

function BreakdownCard(props: { peek: () => IPeek<IBreakdown> | undefined; entry: () => IEntry }) {
  const line = (label: string, size: { additions: number; deletions: number }) => (
    <>
      <span class="font-sans">
        {label}{" "}
        <span class="sr-only">{`${size.additions} additions, ${size.deletions} deletions`}</span>
      </span>
      <span aria-hidden="true" class={`text-right ${ADDED_TEXT}`}>
        +{formatDiffCount(size.additions)}
      </span>
      <span aria-hidden="true" class={`text-right ${REMOVED_TEXT}`}>
        -{formatDiffCount(size.deletions)}
      </span>
    </>
  );
  return (
    <Show when={props.peek()?.Found} fallback="Loading breakdown">
      {(found) => (
        <div class="grid grid-cols-[auto_auto_auto] justify-start gap-x-4 gap-y-1 py-0.5 font-mono tabular-nums">
          <For
            each={BREAKDOWN.filter(([kind]) => {
              const { additions, deletions } = found()[kind];
              return additions !== 0 || deletions !== 0;
            })}
          >
            {([kind, label]) => line(label, found()[kind])}
          </For>
          <div class="col-span-3 border-t border-border" />
          {line("Total", props.entry())}
        </div>
      )}
    </Show>
  );
}

/** Its size, with how that splits on a hover. */
function RowSize(props: { entry: IEntry; rowKey: string }) {
  const dispatch = useDispatch();
  const peeks = useProvider(PullRequestPeeks);
  const peeksState = useEntity(peeks);
  // A push changes the split, so an answer is for the pull request as it was then.
  const key = () => `${props.rowKey} ${props.entry.updatedAt}`;
  const peek = () => peeksState().Breakdowns[key()];
  const read = () => {
    const held = peek();
    if (held === undefined || held.Error !== null)
      void dispatch(peekPull, peeks, "Breakdowns", key(), referenceOf(props.entry));
  };
  const hasTip = () => {
    const held = peek();
    return held === undefined || held.Reading || held.Found !== null;
  };
  return (
    <Show when={props.entry.additions !== 0 || props.entry.deletions !== 0}>
      <span
        class="inline-flex"
        ref={hoverCard(BreakdownCard, { peek, entry: () => props.entry })}
        data-tip={hasTip() ? "" : undefined}
        data-tip-side="bottom"
        onPointerEnter={read}
        onFocusIn={read}
      >
        <PullRequestDiffStat additions={props.entry.additions} deletions={props.entry.deletions} />
      </span>
    </Show>
  );
}

const LABEL_SLOTS = [
  { Shown: "flex min-w-0", Rest: "@xl/pr-row-meta:hidden" },
  { Shown: "hidden min-w-0 @xl/pr-row-meta:flex", Rest: "@3xl/pr-row-meta:hidden" },
  { Shown: "hidden min-w-0 @3xl/pr-row-meta:flex", Rest: "" },
];

/** One to three labels, by the row's width, and how many more there are. */
const RowLabels = (props: { labels: ReadonlyArray<PullRequestLabel> }) => (
  <span class="flex min-w-0 items-center gap-1">
    <For each={props.labels.slice(0, LABEL_SLOTS.length)} keyed={(label) => label.name}>
      {(label, index) => (
        <span class={LABEL_SLOTS[index()]!.Shown}>
          <LabelChip label={label()} inRow>
            <Show when={props.labels.length > index() + 1}>
              <span class={`shrink-0 ${LABEL_SLOTS[index()]!.Rest}`}>
                +{props.labels.length - index() - 1}
              </span>
            </Show>
          </LabelChip>
        </span>
      )}
    </For>
  </span>
);

const ACTIONS: Record<PullRequestQuickAction, { Label: string; Icon: typeof GitMerge }> = {
  close: { Label: "Close", Icon: GitPullRequestClosed },
  merge: { Label: "Merge", Icon: GitMerge },
  ready: { Label: "Ready for review", Icon: GitPullRequestArrow },
  reopen: { Label: "Reopen", Icon: GitPullRequestArrow },
};

function QuickActions(props: {
  row: IPullsRow;
  /** Shift is held, which shows them. */
  shown: boolean;
  busy: boolean;
  allowed: boolean;
  onAct: (action: PullRequestQuickAction) => void;
  onSweep: (press: PointerEvent) => void;
}) {
  const entry = () => props.row.Entry;
  const terms = () => changeRequestTerms(entry().url).singular;
  const stacked = (action: PullRequestQuickAction) =>
    action === "merge" && entry().stack !== undefined
      ? `Open this ${terms()} to merge its stack`
      : undefined;
  const actions = () => pullRequestQuickActions(entry(), props.row.Actions);
  return (
    <Show when={actions().length > 0}>
      <div
        role="group"
        aria-label={`Quick actions for ${terms()} #${entry().number}`}
        class="shrink-0 items-center gap-1 pr-3"
        style={{ display: props.shown || props.busy ? "flex" : "none" }}
      >
        <For each={actions()}>
          {(action) => (
            <Button
              size="xs"
              variant={action === "close" ? "destructive-outline" : "outline"}
              disabled={!props.allowed || props.busy}
              aria-disabled={stacked(action) === undefined ? undefined : "true"}
              aria-description={stacked(action)}
              aria-label={`${ACTIONS[action].Label} #${entry().number}`}
              data-tip={
                stacked(action) ??
                (action === "close"
                  ? "Close immediately, or drag across rows to close several"
                  : `${ACTIONS[action].Label} immediately`)
              }
              onPointerDown={(event) => {
                if (action !== "close" || !isShiftOnly(event)) return;
                event.stopPropagation();
                props.onSweep(event);
              }}
              onClick={(event) => {
                // A key or a screen reader's press has no click count, and needs no Shift.
                if (event.detail > 0 && !isShiftOnly(event)) return;
                if (stacked(action) === undefined) props.onAct(action);
              }}
            >
              <Show
                when={props.busy}
                fallback={
                  <Dynamic component={ACTIONS[action].Icon} aria-hidden="true" class="size-3" />
                }
              >
                <Spinner size="xs" />
              </Show>
              {ACTIONS[action].Label}
            </Button>
          )}
        </For>
      </div>
    </Show>
  );
}

function ChecksPeek(props: {
  peek: IPeek<Parameters<typeof ChecksList>[0]["detail"]> | undefined;
  entry: IEntry;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  // The first line fits below a trigger that the checks themselves won't fit under.
  const side = () => {
    const bounds = props.anchor.getBoundingClientRect();
    return bounds.top > window.innerHeight - bounds.bottom ? "top" : "bottom";
  };
  return (
    <PopoverPopup
      anchor={props.anchor}
      side={side()}
      align="start"
      width="md"
      label="Checks"
      collisionAvoidance={{ align: "shift" }}
      onClose={() => props.onClose()}
    >
      <Show when={props.entry.checksState}>
        {(state) => <p class="mb-2 text-sm font-medium">{checksLook(state()).Label}</p>}
      </Show>
      <Show
        when={props.peek?.Found}
        fallback={
          <p class="text-xs text-muted-foreground">
            {props.peek?.Error ??
              (props.peek?.Reading === false ? "No checks reported" : "Loading checks…")}
          </p>
        }
      >
        {(detail) => (
          <Show
            when={detail().checks.length > 0}
            fallback={<p class="text-xs text-muted-foreground">No checks reported</p>}
          >
            <ChecksList detail={detail()} />
          </Show>
        )}
      </Show>
    </PopoverPopup>
  );
}

function StackPeek(props: {
  peek: IPeek<Parameters<typeof StackLayers>[0]["stack"]> | undefined;
  entry: IEntry;
  anchor: HTMLElement;
  onRetry: () => void;
  onSelect: (number: number) => void;
  onClose: () => void;
}) {
  const stale = () => props.peek?.Error != null;
  return (
    <MenuPopup anchor={props.anchor} align="start" onClose={() => props.onClose()}>
      <MenuGroup>
        <MenuGroupLabel>
          <div class="flex items-center justify-between gap-2">
            <span>{`Stack #${props.peek?.Found?.number ?? props.entry.stack?.number}`}</span>
            <Show when={props.peek?.Found && (stale() || props.peek.Reading)}>
              <span role="status" class="text-xs font-normal">
                {stale() ? "May be stale" : "Refreshing…"}
              </span>
            </Show>
          </div>
        </MenuGroupLabel>
        <Show
          when={props.peek?.Found}
          fallback={
            <MenuGroupLabel>
              {props.peek?.Error ??
                (props.peek?.Reading === false
                  ? "This pull request is no longer in a stack."
                  : "Loading stack…")}
            </MenuGroupLabel>
          }
        >
          {(stack) => (
            <>
              <Show when={stale()}>
                <MenuItem closeOnClick={false} onClick={() => props.onRetry()}>
                  Retry stack refresh
                </MenuItem>
              </Show>
              <StackLayers
                stack={stack()}
                own={props.entry.number}
                onSelect={(number) => props.onSelect(number)}
              />
            </>
          )}
        </Show>
      </MenuGroup>
    </MenuPopup>
  );
}

export interface IRowActions {
  onSelect: (entry: Pick<IEntry, "projectId" | "host" | "repository" | "number">) => void;
  onAct: (key: string, action: PullRequestQuickAction) => void;
  /** A press on a row's Close, which can go on across others. */
  onSweep: (press: PointerEvent, key: string) => void;
}

interface IRowState {
  /** The key of the pull request open beside the list. */
  selected: string | null;
  showProvider: boolean;
  shiftHeld: boolean;
  allowed: boolean;
  isBusy: (key: string) => boolean;
  actions: IRowActions;
}

function Row(
  props: Omit<IRowState, "selected" | "isBusy"> & {
    row: IPullsRow;
    selected: boolean;
    busy: boolean;
    onMenu: (entry: IEntry, anchor: IAnchor) => void;
  },
) {
  const dispatch = useDispatch();
  const peeks = useProvider(PullRequestPeeks);
  const peeksState = useEntity(peeks);
  const [peeking, setPeeking] = createSignal<IOpenPeek | null>(null);
  const entry = () => props.row.Entry;
  const conflict = () => (entry().isDraft ? null : conflictOf(entry()));
  const read = (kind: IPeekKind) =>
    void dispatch(peekPull, peeks, kind, props.row.Key, referenceOf(entry()));
  const open = (Kind: IOpenPeek["Kind"]) => (Anchor: HTMLElement) => {
    setPeeking({ Kind, Anchor });
    read(Kind);
  };
  const look = () => pullRequestLook(entry());
  const provider = () => sourceControlClients.get(entry().provider).label;
  return (
    <>
      <div
        class={`flex items-center rounded-md [content-visibility:auto] [contain-intrinsic-block-size:56.5px] ${
          props.selected
            ? "bg-accent forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
            : "hover:bg-accent/60"
        }`}
      >
        <button
          type="button"
          aria-current={props.selected ? "true" : undefined}
          class="group/pr-row flex w-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-3 py-2.5 text-left focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset"
          onClick={() => props.actions.onSelect(entry())}
        >
          <span class="mt-0.75 flex w-4 shrink-0 flex-col items-center self-start">
            <span class="relative inline-flex">
              <span
                role="img"
                aria-label={lookLabel(look())}
                data-tip={lookLabel(look())}
                class="inline-flex shrink-0"
              >
                <PullRequestIcon look={look()} class="size-4 shrink-0" />
              </span>
              <Show when={conflict()}>
                {(label) => (
                  <span
                    role="img"
                    aria-label={label()}
                    data-tip={label()}
                    class="absolute -right-1 -bottom-1 inline-flex"
                  >
                    <TriangleAlert class="size-3 shrink-0 fill-background text-destructive [stroke-width:2.5]" />
                  </span>
                )}
              </Show>
            </span>
          </span>
          <span class="min-w-0 flex-1">
            <span class="flex min-w-0 items-center gap-1.5 @max-md/pr-list:flex-wrap @max-md/pr-list:gap-y-1">
              <span
                class="min-w-0 truncate text-sm @max-md/pr-list:line-clamp-2 @max-md/pr-list:w-full @max-md/pr-list:wrap-anywhere @max-md/pr-list:whitespace-normal"
                dir={textDirection(entry().title)}
              >
                {entry().title}
              </span>
              <span
                class="shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  props.onMenu(entry(), { X: event.clientX, Y: event.clientY });
                }}
              >
                #{entry().number}
              </span>
              <Show when={entry().visibility === "private"}>
                <span
                  role="img"
                  aria-label="Private"
                  data-tip="Private"
                  class="inline-flex shrink-0 text-muted-foreground"
                >
                  <Lock class="size-3 shrink-0" />
                </span>
              </Show>
              <span class="ml-auto flex shrink-0 items-center gap-1.5 text-2xs">
                <Show when={entry().stack}>
                  {(stack) => (
                    <PeekTrigger
                      open={peeking()?.Kind === "Stacks"}
                      popup="menu"
                      class="shrink-0 text-xs font-normal text-muted-foreground"
                      label={`Stack ${stack().number}, layer ${stack().position} of ${stack().size}`}
                      tip={`View stack #${stack().number}, layer ${stack().position} of ${stack().size}`}
                      onOpen={open("Stacks")}
                    >
                      <Layers aria-hidden="true" class="size-3" />
                      {`${stack().position}/${stack().size}`}
                    </PeekTrigger>
                  )}
                </Show>
                <RowSize entry={entry()} rowKey={props.row.Key} />
              </span>
            </span>
            <span
              class={`@container/pr-row-meta flex min-w-0 items-center gap-1.5 overflow-hidden text-2xs text-muted-foreground ${statusOf(entry()) === null ? "" : "@max-md/pr-list:flex-wrap @max-md/pr-list:gap-y-1"}`}
            >
              <Show when={props.row.Elsewhere}>
                <span
                  class="flex min-w-6 items-center gap-1 overflow-hidden rounded-full border border-border/60 px-1 text-3xs"
                  data-tip="Matched in the description"
                >
                  <span class="sr-only">matched in the description</span>
                  <Search aria-hidden="true" class="size-3 shrink-0" />
                  <span aria-hidden="true" class="hidden truncate @xs/pr-row-meta:block">
                    matched in the description
                  </span>
                </span>
              </Show>
              <Show when={props.showProvider}>
                <span
                  role="img"
                  aria-label={provider()}
                  data-tip={provider()}
                  class="inline-flex shrink-0"
                >
                  <SourceControlIcon kind={entry().provider} class="size-3" />
                </span>
              </Show>
              <span
                class="inline-flex max-w-40 min-w-3.5 items-center gap-1"
                data-tip={actorName(entry().author)}
              >
                <ActorAvatar actor={entry().author} />
                <span class="sr-only @xs/pr-row-meta:not-sr-only @xs/pr-row-meta:truncate">
                  {actorLogin(entry().author)}
                </span>
              </span>
              <span class="truncate">{entry().repository}</span>
              <Show when={entry().labels.length > 0}>
                <RowLabels labels={entry().labels} />
              </Show>
              <Show
                when={statusOf(entry())}
                fallback={
                  <span class="ml-auto shrink-0 whitespace-nowrap tabular-nums">
                    <RelativeTime at={entry().updatedAt} />
                  </span>
                }
              >
                {(status) => (
                  <span class="ml-auto flex max-w-3/5 min-w-0 shrink-0 items-center gap-2 pl-2 @max-md/pr-list:ml-0 @max-md/pr-list:max-w-none @max-md/pr-list:basis-full @max-md/pr-list:justify-between @max-md/pr-list:pl-0">
                    <RowStatus
                      status={status()}
                      open={peeking()?.Kind === "Checks"}
                      onOpen={open("Checks")}
                    />
                    <span class="shrink-0 whitespace-nowrap tabular-nums">
                      <RelativeTime at={entry().updatedAt} />
                    </span>
                  </span>
                )}
              </Show>
            </span>
          </span>
        </button>
        <QuickActions
          row={props.row}
          shown={props.shiftHeld}
          busy={props.busy}
          allowed={props.allowed}
          onAct={(action) => props.actions.onAct(props.row.Key, action)}
          onSweep={(press) => props.actions.onSweep(press, props.row.Key)}
        />
      </div>
      {/* Beside the row's button: inside it, a press in the popup would press the row too. */}
      <Presence when={peeking()}>
        {(held) => (
          <Switch>
            <Match when={held().Kind === "Checks"}>
              <ChecksPeek
                peek={peeksState().Checks[props.row.Key]}
                entry={entry()}
                anchor={held().Anchor}
                onClose={() => setPeeking(null)}
              />
            </Match>
            <Match when={held().Kind === "Stacks"}>
              <StackPeek
                peek={peeksState().Stacks[props.row.Key]}
                entry={entry()}
                anchor={held().Anchor}
                onRetry={() => read("Stacks")}
                onSelect={(number) => props.actions.onSelect({ ...entry(), number })}
                onClose={() => setPeeking(null)}
              />
            </Match>
          </Switch>
        )}
      </Presence>
    </>
  );
}

const GROUP_ICONS: Record<PullRequestGroupKey, typeof Users> = {
  authored: PenLine,
  reviewRequested: Eye,
  others: Users,
};

/** The list, in its groups. Each row carries its key for a sweep of the Close buttons. */
export function PullRequestRows(
  props: IRowState & {
    shown: IPullsShown;
    sweeping: boolean;
    ref: (element: HTMLElement) => void;
  },
) {
  const [menu, setMenu] = createSignal<{ Entry: IEntry; Anchor: IAnchor } | null>(null);
  const copy = async (url: string) => {
    if (await copyText(url)) return;
    toastManager.add({
      type: "error",
      title: "Failed to copy link",
      description: "Clipboard API unavailable.",
    });
  };
  return (
    <div
      ref={(element) => props.ref(element)}
      class={`space-y-3 ${props.sweeping ? "**:pointer-events-none" : ""}`}
    >
      <For each={props.shown.Groups} keyed={(group) => group.Key}>
        {(group) => (
          <div>
            <Show when={group().Label !== ""}>
              <div class="flex items-center gap-2 px-3 pb-1 text-xs font-medium text-muted-foreground/70">
                <Dynamic
                  component={GROUP_ICONS[group().Key]}
                  aria-hidden="true"
                  class="size-3.5 shrink-0"
                />
                <h2 class="shrink-0">{mSource(group().Label)}</h2>
                <span class="shrink-0 text-muted-foreground/50 tabular-nums">
                  {group().Rows.length}
                </span>
                <div aria-hidden="true" class={`${SEPARATOR} min-w-2 flex-1`} />
              </div>
            </Show>
            <ul>
              <For each={group().Rows}>
                {(key, index) => (
                  <li data-pull-request-key={key}>
                    <Show when={index() > 0}>
                      <div aria-hidden="true" class={SEPARATOR} />
                    </Show>
                    <Show when={props.shown.Rows.get(key)}>
                      {(row) => (
                        <Row
                          row={row()}
                          selected={props.selected === pullRequestKey(referenceOf(row().Entry))}
                          showProvider={props.showProvider}
                          shiftHeld={props.shiftHeld}
                          allowed={props.allowed}
                          busy={props.isBusy(key)}
                          actions={props.actions}
                          onMenu={(Entry, Anchor) => setMenu({ Entry, Anchor })}
                        />
                      )}
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </div>
        )}
      </For>
      <Presence when={menu()}>
        {(held) => (
          <MenuPopup
            anchor={held().Anchor}
            align="start"
            sideOffset={0}
            label={`Actions for #${held().Entry.number}`}
            onClose={() => setMenu(null)}
          >
            <MenuItem onClick={() => window.open(held().Entry.url, "_blank", "noopener")}>
              <ArrowUpRight class="size-3.5" />
              {openOnHost(held().Entry.url)}
            </MenuItem>
            <MenuItem onClick={() => void copy(held().Entry.url)}>
              <Link class="size-3.5" />
              Copy link
            </MenuItem>
          </MenuPopup>
        )}
      </Presence>
    </div>
  );
}
