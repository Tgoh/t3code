import {
  workflowChip,
  workflowReferenceIssue,
  workflowReferenceLabel,
  workflowReferencePullRequest,
  workflowReferenceThreadId,
  type WorkflowRunNode,
  workflowRunState,
  type WorkflowRunTone,
} from "@t3tools/client-runtime/workflows";
import type { WorkflowRunReference, WorkflowRunSubject } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import type { JSX } from "@solidjs/web";
import { createContext, For, Match, Show, Switch, useContext } from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import {
  Check,
  CircleCheck,
  CircleDot,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  Link,
  Workflow,
} from "./icons";
import { minute } from "./Infrastructure/clock";
import type { WorkflowInboxLinks } from "./stockWorkflows";
import { relativeTimeAgo } from "./timestamps";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/Empty";

// Follows WorkflowsEmpty.tsx, WorkflowRunProgress.tsx, WorkflowReferences.tsx and the chip and
// state word of WorkflowRunFeed.tsx, all in apps/web/src/components/workflows.

export function WorkflowsEmpty(props: { title: string; children?: JSX.Element }) {
  return (
    <div class="flex min-h-0 flex-1 items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Workflow />
          </EmptyMedia>
          <EmptyTitle>{props.title}</EmptyTitle>
          <EmptyDescription>{props.children}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}

export function RelativeLabel(props: { value: string }) {
  const now = useSelect(minute, useProvider(Environment));
  return <>{relativeTimeAgo(props.value, now())}</>;
}

const CHIP_TONES = [
  "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "bg-rose-500/15 text-rose-700 dark:text-rose-300",
];

/** Which workflow a run is of: the same letters and colour wherever it shows. */
export function WorkflowChip(props: { name: string }) {
  const chip = () => workflowChip(props.name);
  return (
    <span
      aria-hidden="true"
      class={`grid size-4 shrink-0 place-items-center rounded-sm text-4xs leading-none font-bold ${CHIP_TONES[chip().tone]}`}
    >
      {chip().letters}
    </span>
  );
}

const STATE_TONE: Record<WorkflowRunTone, string> = {
  input: "text-warning-foreground",
  failed: "text-destructive",
  working: "text-info-foreground",
  quiet: "text-muted-foreground",
  done: "text-success-foreground",
};

export function WorkflowStateWord(props: { node: WorkflowRunNode }) {
  const state = () => workflowRunState(props.node);
  return (
    <span
      class={`flex shrink-0 items-center gap-1 text-xs font-medium whitespace-nowrap ${STATE_TONE[state().tone]}`}
    >
      <Switch>
        <Match when={state().tone === "working"}>
          <span aria-hidden="true" class="size-1.5 rounded-full bg-info" />
        </Match>
        <Match when={state().tone === "done"}>
          <Check aria-hidden="true" class="size-3" />
        </Match>
      </Switch>
      {state().word}
    </span>
  );
}

const SLOTS = Array.from({ length: 8 }, (_, index) => index);

const DOT_TONE: Record<WorkflowRunTone, string> = {
  input: "bg-warning border-warning",
  failed: "bg-destructive border-destructive",
  working: "bg-info border-info",
  quiet: "bg-muted-foreground border-muted-foreground",
  done: "bg-success border-success",
};

/** A run's steps as a fixed-width track: done ones filled, the one it is on ringed. */
export function WorkflowRunTrack(props: { node: WorkflowRunNode; class?: string }) {
  const tone = () => workflowRunState(props.node).tone;
  const ended = () => props.node.run.endedAt !== null;
  const filled = () =>
    Math.min(props.node.run.progress?.done ?? 0, ended() ? SLOTS.length : SLOTS.length - 1);
  const dot = (index: number) => {
    if (!ended() && index === filled())
      return `size-2 bg-clip-content p-px ring-2 ${DOT_TONE[tone()]}`;
    if (index >= filled()) return "size-1.5 border-border bg-background";
    return `size-1.5 ${ended() ? DOT_TONE[tone()] : "border-foreground/70 bg-foreground/70"}`;
  };
  return (
    <span
      aria-hidden="true"
      class={`relative w-14 shrink-0 items-center justify-between ${props.class ?? "flex"}`}
    >
      <span class="absolute inset-x-0.5 top-1/2 h-px -translate-y-1/2 bg-border" />
      <For each={SLOTS}>
        {(index) => <span class={`relative rounded-full border ${dot(index)}`} />}
      </For>
    </span>
  );
}

const OPEN_INK = "text-emerald-600 dark:text-emerald-300/90";
const CLOSED_INK = "text-red-600 dark:text-red-300/90";
const MERGED_INK = "text-violet-600 dark:text-violet-300/90";
const NO_INK = "text-muted-foreground";

/** A reference, or a run's subject, which says nothing of where it stands. */
type IShownReference = WorkflowRunSubject & Partial<Pick<WorkflowRunReference, "state">>;

function ReferenceMark(props: { reference: IShownReference }) {
  const known = (ink: string) => (props.reference.state === undefined ? NO_INK : ink);
  const mark = () => {
    const { state } = props.reference;
    if (workflowReferencePullRequest(props.reference) !== null) {
      if (state === "closed") return { Icon: GitPullRequestClosed, Ink: CLOSED_INK };
      if (state === "merged") return { Icon: GitMerge, Ink: MERGED_INK };
      return { Icon: GitPullRequest, Ink: known(OPEN_INK) };
    }
    if (workflowReferenceIssue(props.reference) !== null)
      return state === "closed"
        ? { Icon: CircleCheck, Ink: MERGED_INK }
        : { Icon: CircleDot, Ink: known(OPEN_INK) };
    return { Icon: Link, Ink: NO_INK };
  };
  return (
    <Show when={mark().Icon} keyed>
      {(Icon) => <Icon aria-hidden="true" class={`size-3 shrink-0 ${mark().Ink}`} />}
    </Show>
  );
}

const CHIP =
  "inline-flex min-w-0 max-w-72 items-center gap-1.5 rounded-full border border-border bg-card text-foreground";
const CHIP_ACTS =
  "cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none";

export const isWebUrl = (url: string | null): url is string =>
  url !== null && /^https?:\/\//i.test(url);

/** Opens a thread of the picked run in place of the run. `opener` takes focus back when it closes. */
export const OpenRunThread = createContext<(threadId: string, opener: HTMLElement) => void>(
  () => {},
);

/** Something the run touched: a thread opens in place of the run, and anything else on the web. */
export function WorkflowReferenceChip(props: {
  reference: IShownReference;
  /** On a step, where the label is enough. */
  small?: boolean;
}) {
  const openThread = useContext(OpenRunThread);
  const label = () => workflowReferenceLabel(props.reference);
  const title = () => (props.reference.title === label() ? "" : props.reference.title);
  const name = () => (title() === "" ? label() : `${label()} ${title()}`);
  const size = () =>
    props.small === true ? "py-px ps-1.5 pe-2 text-2xs" : "py-0.5 ps-2 pe-2.5 text-xs";
  const content = () => (
    <>
      <ReferenceMark reference={props.reference} />
      <span class="shrink-0 text-muted-foreground">{label()}</span>
      <Show when={props.small !== true && title() !== ""}>
        <span dir={textDirection(title())} class="min-w-0 truncate">
          {title()}
        </span>
      </Show>
    </>
  );
  return (
    <Switch
      fallback={
        <span class={`${CHIP} ${size()}`} data-tip={name()}>
          {content()}
        </span>
      }
    >
      <Match when={workflowReferenceThreadId(props.reference)}>
        {(threadId) => (
          <button
            type="button"
            aria-label={name()}
            class={`${CHIP} ${CHIP_ACTS} ${size()}`}
            onClick={(event) => openThread(threadId(), event.currentTarget)}
          >
            {content()}
          </button>
        )}
      </Match>
      <Match when={isWebUrl(props.reference.url) && props.reference.url}>
        {(url) => (
          <a
            href={url()}
            target="_blank"
            rel="noreferrer"
            aria-label={name()}
            class={`${CHIP} ${CHIP_ACTS} ${size()}`}
          >
            {content()}
          </a>
        )}
      </Match>
    </Switch>
  );
}

export function WorkflowExternalLinks(props: { links: WorkflowInboxLinks["external"] }) {
  return (
    <For each={props.links.filter((link) => isWebUrl(link.url))} keyed={(link) => link.url}>
      {(link) => (
        <a
          href={link().url}
          target="_blank"
          rel="noreferrer"
          class="inline-flex items-center gap-1 rounded-sm px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        >
          {link().label}
          <ExternalLink aria-hidden="true" class="size-3" />
        </a>
      )}
    </For>
  );
}
