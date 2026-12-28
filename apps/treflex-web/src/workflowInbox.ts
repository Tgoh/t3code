import {
  allWorkflowRunNodes,
  groupWorkflowRuns,
  listedWorkflowRuns,
  readWorkflowQuestion,
  withWorkflowRun,
  workflowReferenceIssue,
  workflowReferenceLabel,
  workflowReferencePullRequest,
  workflowReferenceThreadId,
  type WorkflowQuestionView,
  workflowRunInvolves,
  workflowRunLists,
  type WorkflowRunNode,
  workflowRunState,
  type WorkflowRunTone,
} from "@t3tools/client-runtime/workflows";
import {
  workflowQuestionKey,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowRunDetail,
  type WorkflowRunsSnapshot,
  type WorkflowRunSubject,
} from "@t3tools/contracts";
import { parseUrl } from "@t3tools/shared/url";

// Follows workflowInbox.logic.ts and the selection in WorkflowInbox.tsx, both in
// apps/web/src/components/workflows.

/** A question open on a run: what a row is decided by. */
export interface IInboxAsk {
  /** What its reason, answer and progress are kept under. */
  Key: string;
  Question: WorkflowQuestion;
  View: WorkflowQuestionView;
  /** The question's kind, or "" for one asked without one. */
  Kind: string;
}

/** An open question with its run under Needs you, or a whole piece of work under All runs. */
export interface IInboxRow {
  Key: string;
  RunId: string;
  Run: WorkflowRun | null;
  Ask: IInboxAsk | null;
  Item: "issue" | "pr" | "other";
}

export type IInboxSort = "oldest" | "newest";

export interface IInboxFilter {
  Text: string;
  /** Null for every kind. */
  Kind: string | null;
  Sort: IInboxSort;
}

const askOf = (question: WorkflowQuestion): IInboxAsk => ({
  Key: workflowQuestionKey(question),
  Question: question,
  View: readWorkflowQuestion(question),
  Kind: question.kind ?? "",
});

function itemOf(run: WorkflowRun | null): IInboxRow["Item"] {
  const subject = run?.subject;
  if (subject === undefined) return "other";
  if (subject.kind === "pullRequest") return "pr";
  if (subject.kind === "issue") return "issue";
  const path = subject.url === null ? "" : (parseUrl(subject.url)?.pathname ?? "");
  if (/\/pulls?\/\d+/.test(path)) return "pr";
  if (/\/issues\/\d+/.test(path)) return "issue";
  return "other";
}

export function questionRows(snapshot: WorkflowRunsSnapshot): IInboxRow[] {
  const runs = new Map(snapshot.runs.map((run) => [run.runId, run]));
  return snapshot.questions.map((question) => {
    const run = runs.get(question.runId) ?? null;
    const ask = askOf(question);
    return { Key: ask.Key, RunId: question.runId, Run: run, Ask: ask, Item: itemOf(run) };
  });
}

function firstQuestion(node: WorkflowRunNode): WorkflowQuestion | undefined {
  const own = node.questions[0];
  if (own !== undefined) return own;
  for (const child of node.children) {
    const question = firstQuestion(child);
    if (question !== undefined) return question;
  }
  return undefined;
}

/** One row for each piece of work, with the first question open in it, if any. */
export const runRows = (nodes: ReadonlyArray<WorkflowRunNode>): IInboxRow[] =>
  nodes.map((node) => {
    const question = firstQuestion(node);
    return {
      Key: `run:${node.run.runId}`,
      RunId: node.run.runId,
      Run: node.run,
      Ask: question === undefined ? null : askOf(question),
      Item: itemOf(node.run),
    };
  });

function matchesText(row: IInboxRow, text: string): boolean {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [
    row.Ask?.View.title ?? "",
    row.Run?.title ?? "",
    row.Run?.workflow ?? "",
    ...(row.Run?.tags ?? []),
  ]
    .join(" ")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Rows answered here keep their place among the open ones, so nothing moves when one is resolved. */
export function questionQueue(
  open: readonly IInboxRow[],
  answered: readonly IInboxRow[],
  filter: IInboxFilter,
): IInboxRow[] {
  const openKeys = new Set(open.map((row) => row.Key));
  const direction = filter.Sort === "oldest" ? 1 : -1;
  return [...open, ...answered.filter((row) => !openKeys.has(row.Key))]
    .filter(
      (row) =>
        (filter.Kind === null || row.Ask?.Kind === filter.Kind) && matchesText(row, filter.Text),
    )
    .sort(
      (left, right) =>
        direction *
          (left.Ask?.Question.askedAt ?? "").localeCompare(right.Ask?.Question.askedAt ?? "") ||
        left.Key.localeCompare(right.Key),
    );
}

/** Where the selection goes once `from` is resolved: the next open row, else the nearest before it. */
export function nextRow(
  queue: readonly IInboxRow[],
  from: string,
  isOpen: (row: IInboxRow) => boolean,
): IInboxRow | null {
  const at = queue.findIndex((row) => row.Key === from);
  if (at === -1) return queue.find(isOpen) ?? null;
  return queue.slice(at + 1).find(isOpen) ?? queue.slice(0, at).findLast(isOpen) ?? null;
}

/** The stop `step` rows away from `from`; stays put at either end. */
export function stepRow(
  queue: readonly IInboxRow[],
  from: string | null,
  step: 1 | -1,
  stops: (row: IInboxRow) => boolean,
): IInboxRow | null {
  const rows = queue.filter((row) => stops(row) || row.Key === from);
  const at = from === null ? -1 : rows.findIndex((row) => row.Key === from);
  if (at === -1) return (step === 1 ? rows[0] : rows.at(-1)) ?? null;
  return rows[Math.min(rows.length - 1, Math.max(0, at + step))] ?? null;
}

export interface IInboxLinks {
  /** Issues, pull requests and agent threads, the run's subject first. */
  Items: WorkflowRunSubject[];
  External: Array<{ Label: string; Url: string }>;
}

const isItem = (reference: WorkflowRunSubject) =>
  workflowReferenceIssue(reference) !== null ||
  workflowReferencePullRequest(reference) !== null ||
  workflowReferenceThreadId(reference) !== null;

export function inboxLinks(
  row: IInboxRow,
  references: ReadonlyArray<WorkflowRunSubject>,
): IInboxLinks {
  const seen = new Set<string>();
  const all = [...(row.Run?.subject === undefined ? [] : [row.Run.subject]), ...references].filter(
    (reference) => {
      const key = `${reference.kind}:${reference.key}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  );
  const items = all.filter(isItem);
  const covered = new Set(items.flatMap((reference) => reference.url ?? []));
  const external: IInboxLinks["External"] = [];
  const add = (label: string, url: string) => {
    if (covered.has(url)) return;
    covered.add(url);
    external.push({ Label: label, Url: url });
  };
  for (const reference of all) {
    if (!isItem(reference) && reference.url !== null)
      add(workflowReferenceLabel(reference), reference.url);
  }
  for (const link of row.Ask?.View.links ?? []) add(link.label, link.url);
  return { Items: items, External: external };
}

export interface IInboxInput {
  /** The server's list, or null until it arrives. */
  Runs: WorkflowRunsSnapshot | null;
  /** Needs you, rather than All runs. */
  Queue: boolean;
  Filter: IInboxFilter;
  /** The workflow All runs is narrowed to, or null for every one. */
  Workflow: string | null;
  ShowSkipped: boolean;
  /** The run a link names, which shows whatever the list holds. */
  Named: string | null;
  Picked: IInboxRow | null;
  /** Rows answered here, by question. */
  Answered: readonly { Row: IInboxRow }[];
  /** A run read on its own, by id: null while it's being read. */
  detail: (runId: string) => { Data: WorkflowRunDetail | null; Settled: boolean } | null;
}

export interface IInbox {
  Snapshot: WorkflowRunsSnapshot | null;
  /** A run to read on its own, because the list leaves it out. */
  LookUp: string | null;
  Nodes: Record<string, WorkflowRunNode>;
  Open: IInboxRow[];
  Queue: IInboxRow[];
  /** The row shown in the detail. */
  Selected: IInboxRow | null;
  /** The row of the list that stands for it. */
  Current: IInboxRow | null;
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

export const answeredKeys = (answered: readonly { Row: IInboxRow }[]) =>
  new Set(answered.map((entry) => entry.Row.Ask?.Key ?? entry.Row.Key));

/** Whether a question is still to decide here: open on the server, and not answered here. */
export const isOpenAsk = (
  inbox: Pick<IInbox, "Open">,
  answered: readonly { Row: IInboxRow }[],
  ask: IInboxAsk | null,
): ask is IInboxAsk =>
  ask !== null &&
  inbox.Open.some((row) => row.Key === ask.Key) &&
  !answeredKeys(answered).has(ask.Key);

/** The rows J and K stop on: every run under All runs, and only open questions under Needs you. */
export function rowStops(input: Pick<IInboxInput, "Queue" | "Answered">, inbox: IInbox) {
  const open = new Set(inbox.Open.map((row) => row.Key));
  const answered = answeredKeys(input.Answered);
  return (row: IInboxRow) =>
    !input.Queue || (row.Ask !== null && open.has(row.Ask.Key) && !answered.has(row.Ask.Key));
}

export function readInbox(input: IInboxInput): IInbox {
  const { Named, Picked } = input;
  const wanted = Named ?? Picked?.RunId ?? null;
  const lookUp =
    wanted !== null && input.Runs !== null && !input.Runs.runs.some((run) => run.runId === wanted)
      ? wanted
      : null;
  const unlisted = lookUp === null ? null : input.detail(lookUp);
  const snapshot =
    input.Runs === null || (Named !== null && lookUp !== null && unlisted?.Settled !== true)
      ? null
      : withWorkflowRun(input.Runs, unlisted?.Data ?? null);

  const open = snapshot === null ? [] : questionRows(snapshot);
  const openKeys = new Set(open.map((row) => row.Key));
  const answered = answeredKeys(input.Answered);
  const waits = (row: IInboxRow) =>
    row.Ask !== null && openKeys.has(row.Ask.Key) && !answered.has(row.Ask.Key);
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
    Picked.Ask !== null &&
    Picked.Key === Picked.Ask.Key &&
    !openKeys.has(Picked.Key) &&
    !answered.has(Picked.Key)
      ? Picked
      : null;
  const answeredRows = input.Answered.map((entry) => entry.Row);
  const queue = input.Queue
    ? questionQueue(
        open,
        closedElsewhere === null ? answeredRows : [...answeredRows, closedElsewhere],
        input.Filter,
      )
    : runRows(
        (groups === null ? [] : workflowRunLists(groups).all).filter(
          (node) =>
            (workflow === null || workflowRunInvolves(node, workflow)) &&
            (input.ShowSkipped ||
              node.run.status !== "skipped" ||
              node.run.runId === Picked?.RunId),
        ),
      ).filter((row) => matchesText(row, input.Filter.Text));

  const inQueue = new Map(queue.map((row) => [row.Key, row]));
  const namedNode = Named === null ? undefined : nodes.get(Named);
  const namedRow = namedNode === undefined ? null : (runRows([namedNode])[0] ?? null);
  const pickedRow =
    Picked === null
      ? null
      : (inQueue.get(Picked.Key) ??
        queue.find(
          (row) =>
            row.RunId === Picked.RunId ||
            row.RunId === rootOf(Picked.RunId) ||
            row.Ask?.Question.runId === Picked.RunId ||
            (Picked.Ask !== null && row.Ask?.Key === Picked.Ask.Key),
        ) ??
        null);
  let selected: IInboxRow | null;
  if (Named === null)
    selected = pickedRow ?? queue.find((row) => !input.Queue || waits(row)) ?? null;
  // Opening the picked question's run names that run, and the question stays the one picked.
  else if (Picked !== null && Picked.RunId === Named) selected = inQueue.get(Picked.Key) ?? Picked;
  else selected = namedRow === null ? null : (inQueue.get(namedRow.Key) ?? namedRow);
  const current =
    selected === null
      ? null
      : (inQueue.get(selected.Key) ??
        (selected.Ask === null
          ? undefined
          : queue.find((row) => row.Ask?.Key === selected.Ask?.Key)) ??
        (input.Queue ? undefined : inQueue.get(`run:${rootOf(selected.RunId)}`)) ??
        null);

  const kinds = new Map<string, number>();
  for (const row of open) {
    const kind = row.Ask?.Kind ?? "";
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
    ClosedElsewhere: closedElsewhere?.Key ?? null,
    KindCounts: [...kinds],
    WorkflowNames: names,
    Skipped: snapshot === null ? 0 : listedWorkflowRuns(snapshot.runs, false).skipped,
    Waiting: open.filter(waits).length,
    ShownWaiting: input.Queue ? queue.filter(waits).length : 0,
    DetailRunIds:
      selected === null
        ? []
        : [...new Set([selected.Ask?.Question.runId ?? selected.RunId, selected.RunId])],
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
