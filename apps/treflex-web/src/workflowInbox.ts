import {
  allWorkflowRunNodes,
  groupWorkflowRuns,
  listedWorkflowRuns,
  withWorkflowRun,
  workflowRunInvolves,
  workflowRunLists,
  type WorkflowRunNode,
  workflowRunState,
  type WorkflowRunTone,
} from "@t3tools/client-runtime/workflows";
import type { WorkflowRunDetail, WorkflowRunsSnapshot } from "@t3tools/contracts";

import {
  type WorkflowInboxAsk,
  type WorkflowInboxFilter,
  workflowInboxLinks,
  workflowInboxNext,
  workflowInboxPrimaryLink,
  workflowInboxQueue,
  type WorkflowInboxRow,
  workflowInboxRows,
  workflowInboxRunList,
  workflowInboxRunRows,
  workflowInboxStep,
} from "./stockWorkflows";
import { type IRunPane, runPaneOf } from "./workflowPane";

// Follows the selection in apps/web/src/components/workflows/WorkflowInbox.tsx.

export interface IInboxInput {
  /** The server's list, or null until it arrives. */
  Runs: WorkflowRunsSnapshot | null;
  /** Needs you, rather than All runs. */
  Queue: boolean;
  Filter: WorkflowInboxFilter;
  /** The workflow All runs is narrowed to, or null for every one. */
  Workflow: string | null;
  ShowSkipped: boolean;
  /** The run a link names, which shows whatever the list holds. */
  Named: string | null;
  Picked: WorkflowInboxRow | null;
  /** Rows answered here, by question. */
  Answered: readonly { Row: WorkflowInboxRow }[];
  /** A run read on its own, by id: null while it's being read. */
  detail: (runId: string) => { Data: WorkflowRunDetail | null; Settled: boolean } | null;
}

export interface IInbox {
  Snapshot: WorkflowRunsSnapshot | null;
  /** A run to read on its own, because the list leaves it out. */
  LookUp: string | null;
  Nodes: Record<string, WorkflowRunNode>;
  Open: readonly WorkflowInboxRow[];
  Queue: readonly WorkflowInboxRow[];
  /** The row shown in the detail. */
  Selected: WorkflowInboxRow | null;
  /** The row of the list that stands for it. */
  Current: WorkflowInboxRow | null;
  /** The runs have loaded, and none is the one the link names. */
  NamedMissing: boolean;
  /** The picked question, when someone else closed it. */
  ClosedElsewhere: string | null;
  /** Questions of this kind that wait, by kind. */
  KindCounts: Array<[string, number]>;
  WorkflowNames: string[];
  Skipped: number;
  /** Every question waiting, whatever the filter hides. */
  Waiting: number;
  ShownWaiting: number;
  /** The runs whose steps the detail shows: the one that asks first, then the row's own. */
  DetailRunIds: string[];
}

export const answeredKeys = (answered: IInboxInput["Answered"]) =>
  new Set(answered.map((entry) => entry.Row.ask?.key ?? entry.Row.key));

/** Whether a question is still to decide here: open on the server, and not answered here. */
export const isOpenAsk = (
  inbox: Pick<IInbox, "Open">,
  answered: IInboxInput["Answered"],
  ask: WorkflowInboxAsk | null,
): ask is WorkflowInboxAsk =>
  ask !== null &&
  inbox.Open.some((row) => row.key === ask.key) &&
  !answeredKeys(answered).has(ask.key);

/** The rows J and K stop on: every run under All runs, and only open questions under Needs you. */
function rowStops(input: Pick<IInboxInput, "Queue" | "Answered">, inbox: IInbox) {
  const open = new Set(inbox.Open.map((row) => row.key));
  const answered = answeredKeys(input.Answered);
  return (key: string) => !input.Queue || (open.has(key) && !answered.has(key));
}

const rowOf = (inbox: IInbox, key: string | null) =>
  inbox.Queue.find((row) => row.key === key) ?? null;

/** The stop after or before the current row. */
export const steppedRow = (
  input: Pick<IInboxInput, "Queue" | "Answered">,
  inbox: IInbox,
  step: 1 | -1,
) =>
  rowOf(
    inbox,
    workflowInboxStep(inbox.Queue, inbox.Current?.key ?? null, step, rowStops(input, inbox)),
  );

/** The row to show once the question at `key` is answered. */
export function rowAfter(
  input: Pick<IInboxInput, "Queue" | "Answered">,
  inbox: IInbox,
  key: string,
) {
  const stops = rowStops(input, inbox);
  return rowOf(
    inbox,
    workflowInboxNext(inbox.Queue, key, (held) => held !== key && stops(held)),
  );
}

/** What a row is about, which takes the place of what's open over the row left for it. */
export function rowPane(row: WorkflowInboxRow): IRunPane | null {
  const subject = workflowInboxPrimaryLink(row);
  return subject === null ? null : runPaneOf(subject);
}

/** What the picked row links to, from its run and what the server has said its runs touched. */
export const pickedLinks = (
  inbox: IInbox,
  detail: IInboxInput["detail"],
): ReturnType<typeof workflowInboxLinks> =>
  inbox.Selected === null
    ? { inApp: [], external: [] }
    : workflowInboxLinks(
        inbox.Selected,
        inbox.DetailRunIds.flatMap((runId) => detail(runId)?.Data?.references ?? []),
      );

export function readInbox(input: IInboxInput): IInbox {
  const { Named, Picked } = input;
  const wanted = Named ?? Picked?.runId ?? null;
  const lookUp =
    wanted !== null && input.Runs !== null && !input.Runs.runs.some((run) => run.runId === wanted)
      ? wanted
      : null;
  const unlisted = lookUp === null ? null : input.detail(lookUp);
  const snapshot =
    input.Runs === null || (Named !== null && lookUp !== null && unlisted?.Settled !== true)
      ? null
      : withWorkflowRun(input.Runs, unlisted?.Data ?? null);

  const open = snapshot === null ? [] : workflowInboxRows(snapshot);
  const openKeys = new Set(open.map((row) => row.key));
  const answered = answeredKeys(input.Answered);
  const waits = (row: WorkflowInboxRow) =>
    row.ask !== null && openKeys.has(row.ask.key) && !answered.has(row.ask.key);
  const groups =
    snapshot === null
      ? null
      : groupWorkflowRuns(
          snapshot.workflows,
          listedWorkflowRuns(snapshot.runs, true).runs,
          snapshot.questions,
        );
  const nodes = new Map(
    (groups === null ? [] : allWorkflowRunNodes(groups)).map((node) => [node.run.runId, node]),
  );
  const rootOf = (runId: string) => {
    let node = nodes.get(runId);
    while (node?.run.parentRunId != null && nodes.has(node.run.parentRunId))
      node = nodes.get(node.run.parentRunId);
    return node?.run.runId ?? runId;
  };
  const names = groups?.workflows.flatMap((held) => (held.neverRan ? [] : held.name)) ?? [];
  const workflow = names.find((name) => name === input.Workflow) ?? null;
  const closedElsewhere =
    input.Queue &&
    Picked !== null &&
    Picked.ask !== null &&
    Picked.key === Picked.ask.key &&
    !openKeys.has(Picked.key) &&
    !answered.has(Picked.key)
      ? Picked
      : null;
  const answeredRows = input.Answered.map((entry) => entry.Row);
  const queue = input.Queue
    ? workflowInboxQueue(
        open,
        closedElsewhere === null ? answeredRows : [...answeredRows, closedElsewhere],
        input.Filter,
      )
    : workflowInboxRunList(
        workflowInboxRunRows(
          (groups === null ? [] : workflowRunLists(groups).all).filter(
            (node) =>
              (workflow === null || workflowRunInvolves(node, workflow)) &&
              (input.ShowSkipped ||
                node.run.status !== "skipped" ||
                node.run.runId === Picked?.runId),
          ),
        ),
        input.Filter.text,
      );

  const inQueue = new Map(queue.map((row) => [row.key, row]));
  const namedNode = Named === null ? undefined : nodes.get(Named);
  const namedRow = namedNode === undefined ? null : (workflowInboxRunRows([namedNode])[0] ?? null);
  const pickedRow =
    Picked === null
      ? null
      : (inQueue.get(Picked.key) ??
        queue.find(
          (row) =>
            row.runId === Picked.runId ||
            row.runId === rootOf(Picked.runId) ||
            row.ask?.question.runId === Picked.runId ||
            (Picked.ask !== null && row.ask?.key === Picked.ask.key),
        ) ??
        null);
  let selected: WorkflowInboxRow | null;
  if (Named === null)
    selected = pickedRow ?? queue.find((row) => !input.Queue || waits(row)) ?? null;
  // Opening the picked question's run names that run, and the question stays the one picked.
  else if (Picked !== null && Picked.runId === Named) selected = inQueue.get(Picked.key) ?? Picked;
  else selected = namedRow === null ? null : (inQueue.get(namedRow.key) ?? namedRow);
  const current =
    selected === null
      ? null
      : (inQueue.get(selected.key) ??
        (selected.ask === null
          ? undefined
          : queue.find((row) => row.ask?.key === selected.ask?.key)) ??
        (input.Queue ? undefined : inQueue.get(`run:${rootOf(selected.runId)}`)) ??
        null);

  const kinds = new Map<string, number>();
  for (const row of open) {
    const kind = row.ask?.kind ?? "";
    if (waits(row)) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  return {
    Snapshot: snapshot,
    LookUp: lookUp,
    Nodes: Object.fromEntries(nodes),
    Open: open,
    Queue: queue,
    Selected: selected,
    Current: current,
    NamedMissing: Named !== null && snapshot !== null && namedNode === undefined,
    ClosedElsewhere: closedElsewhere?.key ?? null,
    KindCounts: [...kinds],
    WorkflowNames: names,
    Skipped: snapshot === null ? 0 : listedWorkflowRuns(snapshot.runs, false).skipped,
    Waiting: open.filter(waits).length,
    ShownWaiting: input.Queue ? queue.filter(waits).length : 0,
    DetailRunIds:
      selected === null
        ? []
        : [...new Set([selected.ask?.question.runId ?? selected.runId, selected.runId])],
  };
}

// Past this long without a change, a run that says it is working is worth a second look.
const QUIET_MS = 15 * 60_000;

// Follows useWorkflowRunPhase in apps/web/src/components/workflows/WorkflowRunProgress.tsx.
/** What a run is doing, in a few words, and since when. */
export function runPhase(
  node: WorkflowRunNode,
  now: number,
): { Text: string; Tone: WorkflowRunTone; Since: string } {
  const { run } = node;
  const state = workflowRunState(node);
  const step = run.progress?.step ?? null;
  const ended = run.endedAt !== null;
  const working = !ended && state.tone === "working";
  const changed = Math.max(
    Date.parse(run.updatedAt),
    step === null ? 0 : Date.parse(step.startedAt),
  );
  const stalled = working && now - changed > QUIET_MS;
  const text = working && step !== null ? step.name.replaceAll(/[-_]/g, " ") : state.word;
  return {
    Text: stalled ? `${text} · may be stalled` : text,
    Tone: stalled ? "input" : state.tone,
    Since: working && step !== null ? step.startedAt : (run.endedAt ?? run.updatedAt),
  };
}
