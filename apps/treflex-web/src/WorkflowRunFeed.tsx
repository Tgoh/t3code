import {
  buildWorkflowFeed,
  buildWorkflowTimeline,
  isOwnWorkflowAnswer,
  workflowAgentSummary,
  workflowAnswer,
  type WorkflowBeat,
  type WorkflowFeedRow,
  workflowFlowFocus,
  workflowOneLine,
  workflowPausedBeat,
  type WorkflowQuickSteps,
  workflowResultLines,
  workflowRunChildren,
  type WorkflowRunNode,
  workflowRunNow,
  workflowSaidStart,
  workflowStepReferences,
  workflowStepTime,
  type WorkflowTogether,
  workflowWithdrawal,
} from "@t3tools/client-runtime/workflows";
import {
  AuthOrchestrationOperateScope,
  sessionGrantsScope,
  type WorkflowQuestion,
  type WorkflowRun,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { textDirection } from "@t3tools/shared/textDirection";
import type { JSX } from "@solidjs/web";
import {
  createMemo,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
  useContext,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import { useTick } from "./AgentElapsed";
import { hasProviderIcon, ProviderIcon } from "./brand";
import Environment from "./Environment";
import {
  ArrowUpRight,
  Bot,
  Check,
  ChevronRight,
  CircleAlert,
  Hourglass,
  Moon,
  Square,
} from "./icons";
import { workflowsView } from "./Infrastructure/address";
import { Markdown } from "./Markdown";
import { openView } from "./Settings";
import { statusInput } from "./Shell";
import { modelDisplay } from "./ThreadSession";
import { Button } from "./ui/Button";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Presence } from "./ui/Presence";
import {
  OpenRunPane,
  RelativeLabel,
  WorkflowChip,
  WorkflowReferenceChip,
  WorkflowStateWord,
} from "./WorkflowParts";
import WorkflowsPage, { cancelRun, resumeRun, workflowInbox } from "./WorkflowsPage";

// Follows apps/web/src/components/workflows/WorkflowRunFeed.tsx, embedded as the Workflows page
// shows it, so a waiting question is left to the decision beside it.

const SAID_SHOWN = 320;

// A time still counting is told to the second: its tenths would only flicker.
const wholeSeconds = (ms: number) => Math.max(1000, Math.round(ms / 1000) * 1000);
const elapsedOf = (beat: WorkflowBeat) =>
  beat.status === "running" ? wholeSeconds(beat.endMs - beat.startMs) : beat.endMs - beat.startMs;
const stepTime = (ms: number) => workflowStepTime(ms, undefined, undefined);

const ordinals = new Intl.PluralRules("en", { type: "ordinal" });
const SUFFIX: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "st", two: "nd", few: "rd" };
const nthTry = (count: number) => `${count}${SUFFIX[ordinals.select(count)] ?? "th"} try`;

const queuedText = (beat: WorkflowBeat) =>
  beat.ahead === undefined || beat.ahead === 0
    ? "queued, next in line"
    : `queued, ${beat.ahead} ahead`;

const wakesText = (beat: WorkflowBeat, now: number) => {
  const wakes = beat.detail === null ? Number.NaN : Date.parse(beat.detail);
  return Number.isFinite(wakes) && wakes > now
    ? `wakes in ${formatDuration(wholeSeconds(wakes - now))}`
    : "about to wake";
};

const RESTS = new Set<WorkflowBeat["kind"]>(["sleep", "wait", "queue"]);

const latest = (found: readonly WorkflowBeat[]) =>
  found.reduce<WorkflowBeat | undefined>(
    (best, beat) => (best === undefined || beat.endMs >= best.endMs ? beat : best),
    undefined,
  );

const quickKey = (row: WorkflowQuickSteps) => `quick:${row.steps[0]?.name}`;

const END_WORDS: Partial<Record<WorkflowRun["status"], string>> = {
  completed: "Finished",
  stopped: "Stopped",
  skipped: "Skipped",
};

/** The run a step's agent works in, as its thread says it. */
function useStepAgent(beat: () => WorkflowBeat) {
  const environmentState = useEntity(useProvider(Environment));
  const thread = () => {
    const held = beat().kind === "agent" ? beat().thread : null;
    return held === null || held.environmentId !== null
      ? undefined
      : environmentState().Replica.Shell.Threads[held.threadId];
  };
  const instanceId = () => thread()?.modelSelection.instanceId;
  const driver = () => {
    const selection = thread()?.modelSelection;
    return selection === undefined
      ? undefined
      : modelDisplay(environmentState().Replica.Providers, selection).Driver;
  };
  const model = () => {
    const slug = thread()?.modelSelection.model;
    return slug === undefined ? null : formatModelSlugName(slug);
  };
  /** What a running agent does, and whether that is waiting on a person. */
  const live = () => {
    const held = thread();
    const status = held === undefined ? null : statusInput(held, undefined);
    if (status?.hasPendingUserInput === true) return { Text: "Asks you", Asks: true };
    if (status?.hasPendingApprovals === true)
      return { Text: "waits for your approval", Asks: true };
    const runtime = status?.runtime?.status;
    return {
      Text: runtime === "preparing" || runtime === "starting" ? "starting" : "working",
      Asks: false,
    };
  };
  const badge = () => {
    const id = instanceId();
    return id === undefined ? undefined : environmentState().Replica.InstanceBadges[id];
  };
  return { driver, badge, model, live };
}

export function WorkflowRunFeed(props: {
  node: WorkflowRunNode;
  /** The host's own line above the title: its way back, and what it adds. */
  context?: JSX.Element;
  /** Beside the run's linked items, the host's links. */
  links?: JSX.Element;
  hasLinks: boolean;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const page = useProvider(WorkflowsPage);
  const pageState = useEntity(page);
  const inbox = useSelect(workflowInbox, page);
  const dispatch = useDispatch();
  const run = () => props.node.run;
  const ended = () => run().endedAt;
  const tick = useTick(() => ended() === null);
  // An ended run's last step can still read as running for a moment; it ran until the run ended.
  const now = () => {
    const at = ended();
    return at === null ? tick() : Date.parse(at);
  };
  let panel!: HTMLElement;
  const [picked, setPicked] = createSignal<string | null>(null);
  const [confirming, setConfirming] = createSignal(false);
  // Steps already there when the run opens are simply shown; only later ones arrive with motion.
  const openedAt = Date.now();
  const detail = () => pageState().Details[run().runId];
  const data = () => detail()?.Data ?? null;
  const parent = () => {
    const id = run().parentRunId;
    return id == null
      ? null
      : (inbox().Nodes[id]?.run ?? pageState().Details[id]?.Data?.run ?? null);
  };
  const operates = () =>
    sessionGrantsScope(environmentState().Session, AuthOrchestrationOperateScope);
  const busy = useInFlight([resumeRun, cancelRun], () => environmentState());
  const openRun = (runId: string) =>
    void dispatch(openView, environment, workflowsView({ Run: runId }));

  const references = () => data()?.references ?? [];
  const feed = createMemo(() => {
    const held = data();
    return held === null
      ? null
      : buildWorkflowFeed(
          buildWorkflowTimeline({
            run: run(),
            steps: held.steps,
            children: workflowRunChildren(props.node, held),
            nowMs: now(),
          }),
        );
  });
  const beats = createMemo(() =>
    (feed() ?? []).flatMap((row) =>
      row.kind === "quick" ? [] : row.kind === "together" ? row.beats : [row],
    ),
  );
  const questionOf = (beat: WorkflowBeat) =>
    beat.kind === "ask" && beat.status === "running"
      ? (props.node.questions.find((question) => question.name === beat.name) ?? null)
      : null;
  const loose = createMemo(() =>
    props.node.questions.filter((question) => !beats().some((beat) => beat.name === question.name)),
  );
  const pausedAt = () => {
    const rows = feed();
    return rows === null ? null : workflowPausedBeat(rows, run().status);
  };
  const pausedApart = () => run().status === "paused" && pausedAt() === null;
  // A list sends a large result cut short; the run itself has all of it.
  const resultLines = () => workflowResultLines(data()?.run.result ?? run().result);
  const endWord = () => END_WORDS[run().status] ?? "Cancelled";

  const keys = () =>
    new Set([
      ...(feed() ?? []).flatMap((row) => (row.kind === "quick" ? [quickKey(row)] : [])),
      ...beats().map((beat) => `step:${beat.name}`),
      ...loose().map((question) => `question:${question.name}`),
      ...(pausedApart() ? ["pause"] : []),
      ...(ended() === null ? [] : ["end"]),
    ]);
  const marked = createMemo(() => {
    const key = picked();
    return key !== null && keys().has(key) ? key : null;
  });
  /** A finished run opens on its result when that says more than the last answer, else on the last agent's reply. */
  const finishedFocus = () => {
    if (run().status !== "completed") return "end";
    const lastAnswer = beats().findLast(
      (beat) => beat.kind === "ask" && beat.status === "completed",
    );
    const answered = lastAnswer === undefined ? null : workflowAnswer(lastAnswer.result);
    const lines = resultLines();
    if (lines.length > 0 && !(lines.length === 1 && lines[0]?.value === answered?.choice))
      return "end";
    const agent = latest(
      beats().filter((beat) => beat.kind === "agent" && beat.status === "completed"),
    );
    return agent === undefined ? "end" : `step:${agent.name}`;
  };
  const focus = () => {
    const rows = feed();
    if (marked() !== null || rows === null) return marked();
    return ended() !== null
      ? finishedFocus()
      : workflowFlowFocus({
          rows,
          status: run().status,
          ended: false,
          questions: props.node.questions.map((question) => question.name),
        });
  };
  const asking = () => {
    const key = focus();
    return (
      key !== null &&
      (key.startsWith("question:") ||
        beats().some(
          (beat) => `step:${beat.name}` === key && beat.kind === "ask" && beat.status === "running",
        ))
    );
  };
  /** The step the panel shows. While a question waits, that's what led up to it. */
  const shown = createMemo(() => {
    if (!asking()) return focus();
    const before =
      latest(beats().filter((beat) => beat.kind === "agent" && beat.status !== "running")) ??
      beats().findLast(
        (beat) => beat.status !== "running" && beat.kind !== "ask" && !RESTS.has(beat.kind),
      );
    if (before !== undefined) return `step:${before.name}`;
    const quick = (feed() ?? []).findLast((row) => row.kind === "quick");
    return quick?.kind === "quick" ? quickKey(quick) : null;
  });
  const shownBeat = () => beats().find((beat) => `step:${beat.name}` === shown());
  const shownQuick = () =>
    (feed() ?? []).find((row) => row.kind === "quick" && quickKey(row) === shown()) as
      | WorkflowQuickSteps
      | undefined;
  const pick = (key: string) => {
    const asks =
      key.startsWith("question:") ||
      beats().some((beat) => `step:${beat.name}` === key && questionOf(beat) !== null);
    setPicked(asks ? null : key);
    if (!asks) panel.scrollIntoView({ block: "nearest" });
  };
  const pause = (at: { Name: string | null; Attempts: number; Reason: string | null }) => (
    <PauseCard
      run={run()}
      name={at.Name}
      attempts={at.Attempts}
      reason={at.Reason}
      now={now()}
      disabled={busy() || !operates() || run().retired}
      onResume={() => void dispatch(resumeRun, environment, run().runId)}
      kept={(data()?.steps ?? []).some((step) => step.status === "completed")}
    />
  );
  const apart = () => ({ Name: null, Attempts: run().pauses, Reason: run().detail });
  const withoutSteps = () => {
    const rows = feed();
    return (
      rows === null || (rows.length === 0 && run().status === "paused" && loose().length === 0)
    );
  };
  const ranMs = () => {
    const at = ended();
    const started = Date.parse(run().startedAt);
    return at === null ? wholeSeconds(now() - started) : Date.parse(at) - started;
  };

  return (
    <article aria-label={run().title} class="flex w-full min-w-0 flex-col px-5 pt-5 pb-10">
      <header class="flex flex-col gap-1">
        {props.context}
        <Show when={parent()}>
          {(held) => (
            <button
              type="button"
              class="cursor-pointer self-start text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => openRun(held().runId)}
            >
              Part of {held().title}
            </button>
          )}
        </Show>
        <div class="flex items-center gap-2">
          <h2 class="min-w-0 flex-1 text-base font-semibold break-words">
            <bdi dir={textDirection(run().title)}>{run().title}</bdi>
          </h2>
          <WorkflowStateWord node={props.node} />
          <Show when={ended() === null}>
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={busy() || !operates()}
              data-tip="Cancel run"
              onClick={() => setConfirming(true)}
            >
              <Square class="size-2.5 fill-current" />
              Stop
            </Button>
          </Show>
        </div>
        <p class="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <WorkflowChip name={run().workflow} />
          <span>{run().workflow}</span>
          <span aria-hidden="true">·</span>
          <span>
            started <RelativeLabel value={run().startedAt} />
          </span>
          <Show when={run().status !== "paused"}>
            <span aria-hidden="true">·</span>
            <span>
              {ended() === null
                ? `${formatDuration(ranMs())} so far`
                : `took ${formatDuration(ranMs())}`}
            </span>
          </Show>
          <Show when={run().retired}>
            <span aria-hidden="true">·</span>
            <span>its version is no longer registered</span>
          </Show>
        </p>
        <Show when={references().length > 0 || props.hasLinks}>
          <div class="flex flex-wrap items-center gap-1.5 pt-1.5">
            <Show when={references().length > 0}>
              <ul aria-label="What the run touched" class="flex flex-wrap gap-1.5">
                <For each={references()}>
                  {(reference) => (
                    <li class="flex min-w-0">
                      <WorkflowReferenceChip
                        reference={reference}
                        small={reference.title !== "" && run().title.includes(reference.title)}
                      />
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            {props.links}
          </div>
        </Show>
      </header>

      <Show
        when={!withoutSteps()}
        fallback={
          <>
            <Switch>
              <Match when={detail()?.Missing}>
                <p class="mt-4 text-xs text-muted-foreground">
                  This run is no longer on the server.
                </p>
              </Match>
              <Match when={feed() === null && detail()?.Error}>
                {(message) => (
                  <p class="mt-4 text-xs text-destructive" role="alert">
                    {message()}
                  </p>
                )}
              </Match>
              <Match when={feed() === null}>
                <p class="mt-4 text-xs text-muted-foreground" role="status">
                  Loading steps…
                </p>
              </Match>
            </Switch>
            <Show when={run().status === "paused"}>
              <div class="mt-4 border-t border-border pt-4">
                <div class="max-w-2xl">{pause(apart())}</div>
              </div>
            </Show>
          </>
        }
      >
        <div class="mt-4 flex flex-col gap-4 @2xl/feed:flex-row @2xl/feed:items-start">
          <Timeline
            rows={feed() ?? []}
            node={props.node}
            now={now()}
            marked={marked()}
            shown={shown()}
            onPick={pick}
            loose={loose()}
            paused={pausedApart()}
            end={ended() === null ? null : endWord()}
            openedAt={openedAt}
          />
          <section
            ref={(element) => (panel = element)}
            aria-label="What happened"
            class="min-w-0 flex-1 border-t border-border pt-4 @2xl/feed:sticky @2xl/feed:top-4 @2xl/feed:self-stretch @2xl/feed:border-s @2xl/feed:border-t-0 @2xl/feed:ps-6 @2xl/feed:pt-1"
          >
            <Switch fallback={<p class="text-xs text-muted-foreground">Nothing yet.</p>}>
              <Match when={shownBeat()}>
                {(beat) => (
                  <For each={[beat().name]}>
                    {(name) => (
                      <div data-step={name}>
                        <Show when={pausedAt()?.name === name}>
                          <div class="mb-3">
                            {pause({
                              Name: name,
                              Attempts: beat().attempts,
                              Reason: beat().detail ?? run().detail,
                            })}
                          </div>
                        </Show>
                        <BeatCard
                          beat={beat()}
                          child={childOf(props.node, beat())}
                          now={now()}
                          onOpenRun={openRun}
                        />
                        <Show when={references().length > 1}>
                          <div class="mt-4 flex flex-wrap gap-1.5 empty:hidden">
                            <For each={workflowStepReferences(references(), name)}>
                              {(reference) => <WorkflowReferenceChip reference={reference} small />}
                            </For>
                          </div>
                        </Show>
                      </div>
                    )}
                  </For>
                )}
              </Match>
              <Match when={shownQuick()}>{(row) => <QuickStepsCard row={row()} />}</Match>
              <Match when={asking()}>{null}</Match>
              <Match when={focus() === "pause"}>{pause(apart())}</Match>
              <Match when={focus() === "end"}>
                <FeedCard>
                  <CardHead
                    mark={
                      run().status === "completed" ? (
                        <Check class="size-3.5 text-success-foreground" />
                      ) : undefined
                    }
                    name={endWord()}
                    sub={<RelativeLabel value={ended() ?? run().updatedAt} />}
                  />
                  <Show when={run().status !== "completed" && run().detail}>
                    <p class="mt-3 text-sm break-words whitespace-pre-wrap">{run().detail}</p>
                  </Show>
                  <ResultLines lines={resultLines()} />
                </FeedCard>
              </Match>
            </Switch>
          </section>
        </div>
      </Show>
      <Presence when={confirming()}>
        {() => (
          <ConfirmDialog
            question={`Cancel ${run().title}?`}
            consequence="Its agents stop and the run cannot be resumed."
            action="Cancel run"
            onConfirm={() => void dispatch(cancelRun, environment, run().runId)}
            onClose={() => setConfirming(false)}
          />
        )}
      </Presence>
    </article>
  );
}

const childOf = (node: WorkflowRunNode, beat: WorkflowBeat) =>
  node.children.find((child) => child.run.runId === beat.childRun?.runId) ?? null;

type IStepTone = "working" | "input" | "quiet" | "done" | "failed" | "ended";

// Colour says what is live: blue for work under way, amber for a person's turn. Done is quiet.
const RING: Record<IStepTone, string> = {
  working: "stroke-info",
  input: "stroke-warning",
  quiet: "stroke-muted-foreground/60",
  done: "stroke-muted-foreground/45",
  failed: "stroke-destructive",
  ended: "stroke-muted-foreground/60",
};

const DOT: Partial<Record<IStepTone, string>> = {
  working: "fill-info",
  input: "fill-warning",
  quiet: "fill-muted-foreground/60",
};

const BRANCH_DOT: Record<IStepTone, string> = {
  done: "border-transparent bg-muted-foreground/45",
  failed: "border-destructive bg-destructive",
  input: "border-warning bg-warning",
  working: "border-info bg-info",
  quiet: "border-muted-foreground/50 bg-background",
  ended: "border-muted-foreground/50 bg-background",
};

const VERB_TONE = {
  working: "text-info-foreground",
  input: "text-warning-foreground",
  quiet: "text-muted-foreground",
};

const isLive = (tone: IStepTone) => tone === "working" || tone === "input";

/** A step's place on the rail: a ring, filled while it works, ticked when it is done. */
function StepMark(props: {
  tone: IStepTone;
  /** It started while the run was open here. */
  pulse: boolean;
  /** It ended while the run was open here. */
  draw: boolean;
}) {
  return (
    <span aria-hidden="true" class="relative z-10 grid size-5 shrink-0 place-items-center">
      <Show when={isLive(props.tone) && props.pulse}>
        <span
          class={`absolute inset-0.5 rounded-full border-2 opacity-0 motion-safe:animate-step-ping ${
            props.tone === "input" ? "border-warning" : "border-info"
          }`}
        />
      </Show>
      <svg viewBox="0 0 20 20" class="size-5 overflow-visible">
        <circle
          cx="10"
          cy="10"
          r="8.2"
          stroke-width="1.6"
          stroke-dasharray={props.tone === "input" ? "2.6 2.2" : undefined}
          class={`fill-background ${RING[props.tone]}`}
        />
        <Switch>
          <Match when={DOT[props.tone]}>
            {(fill) => <circle cx="10" cy="10" r="3.4" class={fill()} />}
          </Match>
          <Match when={props.tone === "done"}>
            <path
              d="M6.3 10.3l2.5 2.4 4.9-5"
              fill="none"
              stroke-width="1.8"
              stroke-dasharray="12"
              stroke-linecap="round"
              stroke-linejoin="round"
              class={`stroke-muted-foreground ${props.draw ? "motion-safe:animate-check-draw" : ""}`}
            />
          </Match>
          <Match when={props.tone === "failed"}>
            <path
              d="M10 6.2v4.6M10 13.6v.1"
              fill="none"
              stroke-width="1.8"
              stroke-linecap="round"
              class="stroke-destructive"
            />
          </Match>
          <Match when={props.tone === "ended"}>
            <path
              d="M6.6 10h6.8"
              fill="none"
              stroke-width="1.6"
              stroke-linecap="round"
              class="stroke-muted-foreground"
            />
          </Match>
        </Switch>
      </svg>
    </span>
  );
}

function TimelineRow(props: {
  tone: IStepTone;
  /** It started while the run was open here, so it arrives instead of just being there. */
  enters: boolean;
  draw: boolean;
  /** A small mark before the name, such as the agent's provider. */
  lead?: JSX.Element;
  name: string;
  /** What came of it, or a quieter word such as the agent's model. */
  aside?: string | null;
  failed?: boolean;
  verb?: string | null;
  verbTone?: keyof typeof VERB_TONE;
  duration?: string;
  /** The person picked it. */
  marked: boolean;
  /** The panel beside the timeline shows it. */
  shown: boolean;
  onPick: () => void;
  /** A step of a fork, hanging off the branch rather than the rail. */
  sub?: boolean;
}) {
  return (
    <button
      type="button"
      aria-current={props.marked ? "true" : "false"}
      class={[
        "group/row relative flex w-full min-w-0 cursor-pointer items-center gap-2.5 pe-2 text-left",
        props.sub === true ? "py-1 ps-1" : "py-1.5",
        props.enters ? "motion-safe:animate-step-in" : "",
      ]}
      onClick={() => props.onPick()}
    >
      <span
        aria-hidden="true"
        class={`pointer-events-none absolute inset-y-0 start-6 end-0 rounded-lg ${
          props.marked ? "bg-accent" : "group-hover/row:bg-accent/60"
        }`}
      />
      <Show
        when={props.sub === true}
        fallback={<StepMark tone={props.tone} pulse={props.enters} draw={props.draw} />}
      >
        <span aria-hidden="true" class="relative z-10 grid size-5 shrink-0 place-items-center">
          <span class={`size-2.5 rounded-full border-2 ${BRANCH_DOT[props.tone]}`} />
        </span>
      </Show>
      <span class="relative flex min-w-0 flex-1 items-baseline gap-2">
        <span class="flex max-w-[60%] min-w-0 shrink-0 items-baseline gap-1.5">
          <span class="flex self-center empty:hidden">{props.lead}</span>
          <span
            dir="auto"
            class={`min-w-0 truncate text-sm ${
              isLive(props.tone) || props.marked || props.shown
                ? "font-medium text-foreground"
                : "text-foreground/75"
            }`}
          >
            {props.name}
          </span>
        </span>
        <Show when={props.aside}>
          <span
            dir="auto"
            class={`min-w-0 truncate text-xs ${
              props.failed === true ? "text-destructive" : "text-muted-foreground"
            }`}
          >
            {props.aside}
          </span>
        </Show>
      </span>
      <Show when={props.verb}>
        <span
          class={`relative max-w-[40%] shrink-0 truncate text-xs ${VERB_TONE[props.verbTone ?? "working"]}`}
        >
          {props.verb}
        </span>
      </Show>
      <span class="relative min-w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
        {props.duration}
      </span>
      <span
        aria-hidden="true"
        class="relative hidden w-3 shrink-0 place-items-center @2xl/feed:grid"
      >
        <Show when={props.marked || props.shown}>
          <ChevronRight
            class={`size-3 ${props.marked ? "text-foreground" : "text-muted-foreground"}`}
          />
        </Show>
      </span>
    </button>
  );
}

/** The rail beside a row: from the row above to this mark, and on to the next unless it is last. */
function Rail(props: { first: boolean; last: boolean }) {
  return (
    <Show when={!(props.first && props.last)}>
      <span
        aria-hidden="true"
        class={`pointer-events-none absolute start-[9px] w-0.5 bg-border ${
          props.first ? "top-4" : "top-0"
        } ${props.last ? "h-4" : "bottom-0"}`}
      />
    </Show>
  );
}

// A fork leaves the rail under its mark, runs through each step's dot, and rejoins the rail.
// The rail's centre is 10px in and a step's dot 39px in; the mark ends 26px down, the first dot
// sits 46px down, and each dot is 14px below its own row's top.
function BranchOut() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 20"
      class="pointer-events-none absolute start-[9px] top-[26px] h-5 w-8 overflow-visible"
    >
      <path
        d="M1 0V1Q1 7 7 7H24Q30 7 30 13V20"
        fill="none"
        stroke-width="2"
        class="stroke-border"
      />
    </svg>
  );
}

function BranchBack() {
  return (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 32 14"
        class="pointer-events-none absolute -start-4 top-3.5 h-3.5 w-8 overflow-visible"
      >
        <path
          d="M30 0Q30 7 24 7H7Q1 7 1 13V14"
          fill="none"
          stroke-width="2"
          class="stroke-border"
        />
      </svg>
      <span
        aria-hidden="true"
        class="pointer-events-none absolute -start-4 top-7 bottom-0 w-0.5 bg-border"
      />
    </>
  );
}

type ITimelineItem =
  | { Kind: "row"; Key: string; Row: WorkflowFeedRow }
  | { Kind: "asked"; Key: string; Question: WorkflowQuestion }
  | { Kind: "pause"; Key: "pause" }
  | { Kind: "end"; Key: "end" };

const rowKey = (row: WorkflowFeedRow) =>
  row.kind === "quick"
    ? (row.steps[0]?.name ?? "quick")
    : row.kind === "together"
      ? (row.beats[0]?.name ?? "together")
      : row.name;

/**
 * The run as it went, one line per step that took time or involved someone. Steps that ran at once
 * hang off a branch. It never draws what comes next, since a run can branch.
 */
function Timeline(props: {
  rows: readonly WorkflowFeedRow[];
  node: WorkflowRunNode;
  now: number;
  marked: string | null;
  shown: string | null;
  onPick: (key: string) => void;
  /** Questions whose step isn't in the list yet. */
  loose: readonly WorkflowQuestion[];
  /** The run is paused, and not at a step that failed. */
  paused: boolean;
  /** How the run ended, once it has. */
  end: string | null;
  openedAt: number;
}) {
  const items = createMemo((): ITimelineItem[] => [
    ...props.rows.map((row) => ({ Kind: "row", Key: rowKey(row), Row: row }) as const),
    // Keyed like its step's row, which takes its place.
    ...props.loose.map(
      (question) => ({ Kind: "asked", Key: question.name, Question: question }) as const,
    ),
    ...(props.paused ? [{ Kind: "pause", Key: "pause" } as const] : []),
    // A finished run needs no closing row: the header says so.
    ...(props.end !== null && props.node.run.status !== "completed"
      ? [{ Kind: "end", Key: "end" } as const]
      : []),
  ]);
  const beatRow = (beat: () => WorkflowBeat, sub = false) => (
    <BeatRow
      beat={beat()}
      child={childOf(props.node, beat())}
      asks={props.node.questions.some((asked) => asked.name === beat().name)}
      now={props.now}
      marked={props.marked === `step:${beat().name}`}
      shown={props.shown === `step:${beat().name}`}
      onPick={() => props.onPick(`step:${beat().name}`)}
      sub={sub}
      openedAt={props.openedAt}
    />
  );
  const rowOf = <K extends WorkflowFeedRow["kind"]>(item: ITimelineItem, ...kinds: K[]) =>
    item.Kind === "row" && kinds.includes(item.Row.kind as K)
      ? (item.Row as Extract<WorkflowFeedRow, { kind: K }>)
      : undefined;
  const beatOf = (item: ITimelineItem) =>
    item.Kind === "row" && item.Row.kind !== "quick" && item.Row.kind !== "together"
      ? item.Row
      : undefined;
  return (
    <nav aria-label="Steps so far" class="w-full shrink-0 @2xl/feed:w-[max(24rem,40%)]">
      <ol>
        <For each={items()} keyed={(item) => item.Key}>
          {(item, index) => (
            <li class="relative">
              <Rail
                first={index() === 0}
                last={
                  rowOf(item(), "together") !== undefined ||
                  (index() === items().length - 1 && props.end !== null)
                }
              />
              <Switch>
                <Match when={beatOf(item())}>{(beat) => beatRow(beat)}</Match>
                <Match when={rowOf(item(), "quick")}>
                  {(row) => (
                    <TimelineRow
                      tone="done"
                      enters={false}
                      draw={row().endMs > props.openedAt}
                      name={quickNames(row())}
                      duration={stepTime(Math.max(0, row().endMs - row().startMs))}
                      marked={props.marked === quickKey(row())}
                      shown={props.shown === quickKey(row())}
                      onPick={() => props.onPick(quickKey(row()))}
                    />
                  )}
                </Match>
                <Match when={rowOf(item(), "together")}>
                  {(row) => (
                    <>
                      <TogetherHead
                        row={row()}
                        questions={props.node.questions}
                        openedAt={props.openedAt}
                      />
                      <BranchOut />
                      <ol class="relative ms-[9px] ps-4">
                        <For each={row().beats} keyed={(beat) => beat.name}>
                          {(beat, at) => {
                            const last = () => at() === row().beats.length - 1;
                            return (
                              <li class="relative">
                                <Show when={!(at() === 0 && last())}>
                                  <span
                                    aria-hidden="true"
                                    class={`pointer-events-none absolute start-[13px] w-0.5 bg-border ${
                                      at() === 0 ? "top-3.5" : "top-0"
                                    } ${last() ? "h-3.5" : "bottom-0"}`}
                                  />
                                </Show>
                                <Show when={last()}>
                                  <BranchBack />
                                </Show>
                                {beatRow(beat, true)}
                              </li>
                            );
                          }}
                        </For>
                      </ol>
                    </>
                  )}
                </Match>
                <Match
                  when={(() => {
                    const held = item();
                    return held.Kind === "asked" ? held.Question : undefined;
                  })()}
                >
                  {(asked) => (
                    <TimelineRow
                      tone="input"
                      enters={Date.parse(asked().askedAt) > props.openedAt}
                      draw={false}
                      name={asked().name}
                      verb="Asks you"
                      verbTone="input"
                      marked={props.marked === `question:${asked().name}`}
                      shown={props.shown === `question:${asked().name}`}
                      onPick={() => props.onPick(`question:${asked().name}`)}
                    />
                  )}
                </Match>
                <Match when={item().Kind === "pause"}>
                  <TimelineRow
                    tone="failed"
                    enters={false}
                    draw={false}
                    name="Paused"
                    marked={props.marked === "pause"}
                    shown={props.shown === "pause"}
                    onPick={() => props.onPick("pause")}
                  />
                </Match>
                <Match when={item().Kind === "end"}>
                  <TimelineRow
                    tone="ended"
                    enters={
                      Date.parse(props.node.run.endedAt ?? props.node.run.updatedAt) >
                      props.openedAt
                    }
                    draw={false}
                    name={props.end ?? ""}
                    aside={props.node.run.detail}
                    marked={props.marked === "end"}
                    shown={props.shown === "end"}
                    onPick={() => props.onPick("end")}
                  />
                </Match>
              </Switch>
            </li>
          )}
        </For>
      </ol>
      <Show when={props.end === null}>
        <span
          aria-hidden="true"
          class="ms-[9px] block h-5 w-0 border-s-2 border-dashed border-border"
        />
      </Show>
    </nav>
  );
}

function quickNames(row: WorkflowQuickSteps): string {
  const names = row.steps.map((step) => step.name);
  const first = names.slice(0, 2).join(" · ");
  return names.length <= 2 ? first : `${first} and ${names.length - 2} more`;
}

function TogetherHead(props: {
  row: WorkflowTogether;
  questions: readonly WorkflowQuestion[];
  openedAt: number;
}) {
  const running = () => props.row.beats.filter((beat) => beat.status === "running");
  // Steps that only sleep or wait are under way without working.
  const working = () => running().some((beat) => !RESTS.has(beat.kind));
  const startMs = () => Math.min(...props.row.beats.map((beat) => beat.startMs));
  const endMs = () => Math.max(...props.row.beats.map((beat) => beat.endMs));
  const tone = (): IStepTone => {
    if (running().some((beat) => props.questions.some((asked) => asked.name === beat.name)))
      return "input";
    if (working()) return "working";
    if (running().length > 0) return "quiet";
    return props.row.beats.some((beat) => beat.status === "failed") ? "failed" : "done";
  };
  return (
    <div class="flex items-center gap-2.5 py-1.5 pe-2">
      <StepMark
        tone={tone()}
        pulse={startMs() > props.openedAt}
        draw={running().length === 0 && endMs() > props.openedAt}
      />
      <span
        class={`min-w-0 flex-1 truncate text-sm ${
          running().length > 0 ? "font-medium" : "text-muted-foreground"
        }`}
      >
        {props.row.beats.length} in parallel
      </span>
      <Show when={working()}>
        <span class="text-xs text-info-foreground">{running().length} running</span>
      </Show>
      <span class="min-w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
        {stepTime(running().length > 0 ? wholeSeconds(endMs() - startMs()) : endMs() - startMs())}
      </span>
      <span aria-hidden="true" class="hidden w-3 shrink-0 @2xl/feed:block" />
    </div>
  );
}

function BeatRow(props: {
  beat: WorkflowBeat;
  child: WorkflowRunNode | null;
  /** Its question is open. */
  asks: boolean;
  now: number;
  marked: boolean;
  shown: boolean;
  onPick: () => void;
  sub: boolean;
  openedAt: number;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const agent = useStepAgent(() => props.beat);
  const under = () => props.beat.status === "running";
  const failed = () => props.beat.status === "failed";
  const said = () => workflowAgentSummary(props.beat).said;
  const needsYou = () =>
    under() &&
    (props.asks || props.beat.kind === "ask" || (props.beat.kind === "agent" && agent.live().Asks));
  const verb = () => {
    if (!under()) return null;
    switch (props.beat.kind) {
      case "agent":
        return agent.live().Text;
      case "ask":
        // Without its question it was just answered, and the step is about to say so.
        return props.asks ? "Asks you" : null;
      case "sleep":
        return wakesText(props.beat, props.now);
      case "wait":
        return "waiting";
      case "queue":
        return queuedText(props.beat);
      case "run":
        return props.child === null ? "running" : workflowRunNow(props.child);
      case "step":
        return "running";
    }
  };
  const outcome = () => {
    if (failed()) return workflowOneLine(props.beat.detail ?? "failed");
    if (under()) return null;
    switch (props.beat.kind) {
      case "agent": {
        const words = said();
        return words === null ? null : workflowOneLine(words);
      }
      case "ask": {
        const answer = workflowAnswer(props.beat.result);
        if (answer !== null)
          return answer.answeredBy === null ||
            isOwnWorkflowAnswer(answer, environmentState().Session.sessionId)
            ? `You said ${answer.choice}`
            : `${answer.answeredBy} said ${answer.choice}`;
        const withdrawal = workflowWithdrawal(props.beat.result);
        return withdrawal === null ? "nobody answered" : `withdrawn by ${withdrawal.by}`;
      }
      case "run":
        return props.child === null ? null : workflowRunNow(props.child);
      case "step": {
        const first = workflowResultLines(props.beat.result)[0];
        if (first === undefined) return null;
        return first.label === null ? first.value : `${first.label}: ${first.value}`;
      }
      default:
        return null;
    }
  };
  const tone = (): IStepTone => {
    if (failed()) return "failed";
    if (needsYou()) return "input";
    if (!under()) return "done";
    return RESTS.has(props.beat.kind) ? "quiet" : "working";
  };
  return (
    <TimelineRow
      tone={tone()}
      enters={props.beat.startMs > props.openedAt}
      draw={!under() && props.beat.endMs > props.openedAt}
      lead={
        <Switch>
          <Match when={props.beat.kind === "agent" && hasProviderIcon(agent.driver())}>
            <ProviderIcon driver={agent.driver()} size={14} badge={agent.badge()} dot />
          </Match>
          <Match when={props.beat.kind === "run"}>
            <WorkflowChip name={props.beat.childRun?.workflow ?? props.beat.name} />
          </Match>
        </Switch>
      }
      name={props.beat.childRun?.title ?? props.beat.name}
      aside={
        outcome() ??
        (props.beat.kind === "agent" && (under() || said() === null) ? agent.model() : null)
      }
      failed={failed()}
      verb={verb()}
      verbTone={needsYou() ? "input" : RESTS.has(props.beat.kind) ? "quiet" : "working"}
      duration={stepTime(elapsedOf(props.beat))}
      marked={props.marked}
      shown={props.shown}
      onPick={props.onPick}
      sub={props.sub}
    />
  );
}

function FeedCard(props: { label?: string; reveal?: boolean; children: JSX.Element }) {
  let card!: HTMLElement;
  onSettled(() => {
    if (untrack(() => props.reveal) === true) card.scrollIntoView({ block: "nearest" });
  });
  return (
    <section ref={(element) => (card = element)} aria-label={props.label} class="min-w-0">
      {props.children}
    </section>
  );
}

function CardHead(props: {
  mark?: JSX.Element;
  name: string;
  sub?: JSX.Element;
  action?: JSX.Element;
}) {
  return (
    <div class="min-w-0">
      <div class="flex min-w-0 items-center gap-2">
        <span class="grid h-6 shrink-0 place-items-center empty:hidden">{props.mark}</span>
        <div dir="auto" class="min-w-0 flex-1 truncate text-base leading-6 font-semibold">
          {props.name}
        </div>
        <div class="flex shrink-0 items-center gap-2 empty:hidden">{props.action}</div>
      </div>
      <div class="mt-0.5 text-xs break-words text-muted-foreground empty:hidden">{props.sub}</div>
    </div>
  );
}

function ResultLines(props: { lines: ReturnType<typeof workflowResultLines> }) {
  return (
    <Show when={props.lines.length > 0}>
      <Show
        when={props.lines.every((line) => line.label === null)}
        fallback={
          <Facts
            facts={props.lines.map((line) => ({ label: line.label ?? "", value: line.value }))}
          />
        }
      >
        <div class="mt-3 flex flex-col gap-1 text-sm">
          <For each={props.lines}>
            {(line) => <p class="break-words whitespace-pre-wrap">{line.value}</p>}
          </For>
        </div>
      </Show>
    </Show>
  );
}

function Facts(props: { facts: readonly { readonly label: string; readonly value: string }[] }) {
  return (
    <dl class="mt-3 grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      <For each={props.facts}>
        {(fact) => (
          <div class="contents">
            <dt class="truncate text-muted-foreground">{fact.label}</dt>
            <dd class="break-words whitespace-pre-wrap">{fact.value}</dd>
          </div>
        )}
      </For>
    </dl>
  );
}

function QuickStepsCard(props: { row: WorkflowQuickSteps }) {
  return (
    <FeedCard label="Quick steps">
      <ul class="flex flex-col gap-1.5 text-sm">
        <For each={props.row.steps}>
          {(step) => (
            <li class="break-words">
              <span class="font-semibold">{step.name}</span>
              <ResultLines lines={workflowResultLines(step.result)} />
            </li>
          )}
        </For>
      </ul>
    </FeedCard>
  );
}

function BeatCard(props: {
  beat: WorkflowBeat;
  child: WorkflowRunNode | null;
  now: number;
  onOpenRun: (runId: string) => void;
}) {
  const under = () => props.beat.status === "running";
  const length = () => formatDuration(elapsedOf(props.beat));
  const tries = () => (props.beat.attempts > 1 ? ` · ${nthTry(props.beat.attempts)}` : "");
  const title = () => props.beat.childRun?.title ?? props.beat.name;
  const rest = () => {
    switch (props.beat.kind) {
      case "sleep":
        return under() ? wakesText(props.beat, props.now) : `slept · ${length()}`;
      case "queue":
        return `${under() ? queuedText(props.beat) : "queued"} · ${length()}`;
      default:
        return under() ? `${length()} so far` : `waited · ${length()}`;
    }
  };
  const step = () => {
    if (under()) return `running for ${length()}${tries()}`;
    return `${props.beat.status === "failed" ? "failed · " : ""}${length()}${tries()}`;
  };
  return (
    <Switch
      fallback={
        <FeedCard label={props.beat.name}>
          <CardHead
            mark={
              under() ? (
                <span aria-hidden="true" class="size-1.5 rounded-full bg-info" />
              ) : undefined
            }
            name={props.beat.name}
            sub={step()}
          />
          <Show when={props.beat.status === "failed" && props.beat.detail}>
            <p class="mt-3 text-sm break-words whitespace-pre-wrap text-destructive">
              {props.beat.detail}
            </p>
          </Show>
          <Show when={!under()}>
            <ResultLines lines={workflowResultLines(props.beat.result)} />
          </Show>
        </FeedCard>
      }
    >
      <Match when={props.beat.kind === "agent"}>
        <AgentCard beat={props.beat} />
      </Match>
      <Match when={props.beat.kind === "ask"}>
        <AnswerCard beat={props.beat} length={length()} />
      </Match>
      <Match when={RESTS.has(props.beat.kind)}>
        <FeedCard label={props.beat.name}>
          <CardHead
            mark={
              <Show when={under()}>
                <Show
                  when={props.beat.kind === "sleep"}
                  fallback={<Hourglass class="size-3.5 text-muted-foreground" />}
                >
                  <Moon class="size-3.5 text-muted-foreground" />
                </Show>
              </Show>
            }
            name={props.beat.name}
            sub={rest()}
          />
        </FeedCard>
      </Match>
      <Match when={props.beat.kind === "run"}>
        <FeedCard label={title()}>
          <CardHead
            mark={<WorkflowChip name={props.beat.childRun?.workflow ?? props.beat.name} />}
            name={title()}
            sub={
              props.child === null
                ? `${props.beat.childRun?.workflow ?? ""} · ${length()}`
                : `${props.child.run.workflow} · ${workflowRunNow(props.child)}`
            }
            action={
              <>
                <Show when={props.child}>{(child) => <WorkflowStateWord node={child()} />}</Show>
                <Show when={props.beat.childRun}>
                  {(child) => (
                    <Button
                      size="compact"
                      variant="outline"
                      onClick={() => props.onOpenRun(child().runId)}
                    >
                      Open run
                    </Button>
                  )}
                </Show>
              </>
            }
          />
        </FeedCard>
      </Match>
    </Switch>
  );
}

function AnswerCard(props: { beat: WorkflowBeat; length: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const answer = () => workflowAnswer(props.beat.result);
  const withdrawal = () => (answer() === null ? workflowWithdrawal(props.beat.result) : null);
  const who = () => {
    const held = answer();
    return held === null || isOwnWorkflowAnswer(held, environmentState().Session.sessionId)
      ? "You"
      : (held.answeredBy ?? "You");
  };
  const sub = () => {
    if (answer() !== null) return props.length;
    return `${withdrawal() === null ? "nobody answered" : "withdrawn"} · ${props.length}`;
  };
  return (
    <FeedCard label={props.beat.name}>
      <CardHead name={props.beat.name} sub={sub()} />
      <Show when={withdrawal()}>
        {(held) => (
          <p class="mt-3 text-sm">
            Withdrawn by {held().by}
            {held().reason === null ? "." : `: ${held().reason}`}
          </p>
        )}
      </Show>
      <Show when={answer()}>
        {(held) => (
          <>
            <p class="mt-3 text-sm">
              {who()} said <span class="font-semibold">{held().choice}</span>
              {held().reason === null ? "." : `: ${held().reason}`}
            </p>
            <Show when={held().answeredAt}>
              {(at) => (
                <p class="mt-1 text-xs text-muted-foreground">
                  answered <RelativeLabel value={at()} />
                </p>
              )}
            </Show>
          </>
        )}
      </Show>
    </FeedCard>
  );
}

function AgentCard(props: { beat: WorkflowBeat }) {
  const openPane = useContext(OpenRunPane);
  const agent = useStepAgent(() => props.beat);
  const [all, setAll] = createSignal(false);
  const under = () => props.beat.status === "running";
  const summary = createMemo(() => workflowAgentSummary(props.beat));
  const start = () => {
    const { said } = summary();
    return said === null ? null : workflowSaidStart(said, SAID_SHOWN);
  };
  const elsewhere = () => props.beat.thread?.environmentId ?? null;
  const sub = () =>
    [
      agent.model(),
      under() ? agent.live().Text : null,
      formatDuration(elapsedOf(props.beat)),
      props.beat.attempts > 1 ? nthTry(props.beat.attempts) : null,
      elsewhere() === null ? null : `on ${elsewhere()}`,
    ]
      .filter((part) => part !== null)
      .join(" · ");
  return (
    <FeedCard label={props.beat.name}>
      <CardHead
        mark={
          <Show
            when={hasProviderIcon(agent.driver())}
            fallback={
              <Bot
                aria-hidden="true"
                class={`size-4 ${under() ? "text-info-foreground" : "text-muted-foreground"}`}
              />
            }
          >
            <ProviderIcon driver={agent.driver()} size={14} badge={agent.badge()} dot />
          </Show>
        }
        name={props.beat.name}
        sub={sub()}
        action={
          <Show when={props.beat.thread}>
            {(thread) => (
              <Show
                when={thread().environmentId === null}
                fallback={
                  <span class="text-xs text-muted-foreground">
                    Thread on {thread().environmentId}
                  </span>
                }
              >
                <Button
                  size="compact"
                  variant="ghost-muted"
                  onClick={(event) =>
                    openPane({ ThreadId: thread().threadId }, event.currentTarget)
                  }
                >
                  {under() ? "Watch live" : "Transcript"}
                  <ArrowUpRight />
                </Button>
              </Show>
            )}
          </Show>
        }
      />
      <Show when={props.beat.status === "failed" && props.beat.detail}>
        <p class="mt-3 flex gap-1.5 text-sm text-destructive">
          <CircleAlert class="mt-0.5 size-3.5 shrink-0" />
          <span class="min-w-0 break-words whitespace-pre-wrap">{props.beat.detail}</span>
        </p>
      </Show>
      <Show when={summary().said}>
        {(said) => (
          <div class="mt-3 border-t border-border/60 pt-3 text-sm">
            <Markdown text={all() ? said() : (start() ?? said())} fromUser={false} threadless />
            <Show when={start() !== null}>
              <button
                type="button"
                aria-expanded={all() ? "true" : "false"}
                class="mt-1 cursor-pointer text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                onClick={() => setAll(!all())}
              >
                {all() ? "Show less" : "Show more"}
              </button>
            </Show>
          </div>
        )}
      </Show>
      <Show when={summary().facts.length > 0}>
        <Facts facts={summary().facts} />
      </Show>
    </FeedCard>
  );
}

function PauseCard(props: {
  run: WorkflowRun;
  /** The step it stopped at, when the steps say which. */
  name: string | null;
  attempts: number;
  reason: string | null;
  now: number;
  disabled: boolean;
  onResume: () => void;
  /** Steps before it finished, and resuming keeps them. */
  kept: boolean;
}) {
  const next = () => {
    if (props.run.retired) return "cannot go on until its workflow version is registered again";
    const resumes = props.run.resumesAt === null ? Number.NaN : Date.parse(props.run.resumesAt);
    if (!Number.isFinite(resumes)) return "waits for you to resume it";
    return resumes > props.now
      ? `tries again by itself in ${formatDuration(wholeSeconds(resumes - props.now))}`
      : "about to try again by itself";
  };
  return (
    <FeedCard label="Why it paused" reveal>
      <CardHead
        mark={<CircleAlert class="size-3.5 text-destructive" />}
        name={props.name === null ? "Paused" : `Paused at ${props.name}`}
        sub={
          <>
            {props.attempts > 0 ? `${nthTry(props.attempts)} · ` : ""}
            <RelativeLabel value={props.run.updatedAt} /> · {next()}
          </>
        }
        action={
          <Button size="compact" disabled={props.disabled} onClick={() => props.onResume()}>
            Resume
          </Button>
        }
      />
      <Show when={props.reason}>
        <p class="mt-3 text-sm break-words whitespace-pre-wrap">{props.reason}</p>
      </Show>
      <Show when={props.kept}>
        <p class="mt-2 text-xs text-muted-foreground">
          Only the failed step runs again; what finished before it is kept.
        </p>
      </Show>
    </FeedCard>
  );
}
