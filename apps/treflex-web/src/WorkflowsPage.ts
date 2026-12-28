import { applyWorkflowRunsUpdate } from "@t3tools/contracts";
import type {
  WorkflowDefinitionFiles,
  WorkflowDefinitionProblem,
  WorkflowRunDetail,
  WorkflowRunsSnapshot,
} from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  closeResource,
  entity,
  type Entity,
  handOff,
  isEnded,
  named,
  open,
  type OpenGenerator,
  openResource,
  publishToNearest,
  type ResourceDeliveryOf,
  resourceStatus,
  select,
  type SelectorGenerator,
} from "treflex";
import { createProvider } from "treflex-solid";

import type { IEnvironment } from "./Environment";
import { inboxLogic } from "./inboxLoader";
import type { IWorkflowsView } from "./Infrastructure/address";
import { ServerError } from "./Infrastructure/serverError";
import { toastFailure } from "./Infrastructure/toasts";
import {
  answerWorkflowEffect,
  cancelWorkflowEffect,
  resumeWorkflowEffect,
  workflowFilesEffect,
  workflowRunEffect,
} from "./Infrastructure/workflows";
import { getDefaultIssuePanel, type IIssuePanel, issueKey, showIssue } from "./Issue";
import {
  followPullRequest,
  getDefaultPullRequestPanel,
  type IPullRequestPanel,
  pullRequestKey,
} from "./PullRequest";
import type { WorkflowInboxFilter, WorkflowInboxLinks, WorkflowInboxRow } from "./stockWorkflows";
import type { IInbox } from "./workflowInbox";
import {
  type IRunPane,
  referencedIssue,
  referencedPullRequest,
  runPaneOf,
  samePane,
  shownPane,
} from "./workflowPane";

declare module "treflex" {
  interface ResourceRegistry {
    "Workflows/Runs": { type: "workflowRuns" };
  }
  interface MessageRegistry {
    /** Another row was picked: the thread or pull request it's about, or no run when it has none. */
    "Workflows/Picked": ({ RunId: string } & IRunPane) | { RunId: null };
  }
}

export interface IRunDetail {
  /** The state of the run list it was last read at, or null to read it again. */
  ReadAt: string | null;
  Reading: boolean;
  Data: WorkflowRunDetail | null;
  Error: string | null;
  /** The server answered that it has no such run. */
  Missing: boolean;
}

/** An edited workflow file, or what its last save here came to. Kept while the page is away. */
export interface IDefinitionDraft {
  /** The text the edits started from. */
  Base: string;
  /** The server had no such file then. */
  New: boolean;
  /** The person's text, or null with nothing unsaved. */
  Text: string | null;
  /** The text being saved. */
  Saving: string | null;
  Problems: readonly WorkflowDefinitionProblem[];
  /** The last save wrote the file, so `Problems` are why it doesn't run, not why it was refused. */
  Written: boolean;
  /** The files' revision when `Problems` were found. */
  Revision: number | null;
  /** Why the last save got no answer. */
  Failure: string | null;
}

/** The Workflows page, which `showView` makes as the page opens and removes as it closes. */
export interface IWorkflowsPage extends Entity<IWorkflowsPage> {
  EnvironmentId: string;
  Runs: WorkflowRunsSnapshot | null;
  /** Goes up with each change to `Runs`, since a step doesn't move its run's `updatedAt`. */
  Revision: number;
  Error: string | null;
  /** Needs you, rather than All runs. */
  Queue: boolean;
  /** The picked question's run shows in place of the question. */
  RunOpen: boolean;
  /** The run the address names. */
  AddressRun: string | null;
  /** The run a link named, until a row is picked. */
  Named: string | null;
  /** A copy of the row, not its key, so one closed elsewhere stays shown where it was. */
  Picked: WorkflowInboxRow | null;
  /** Counts the person's own picks, so an answer that lands later knows whether they moved on. */
  Picks: number;
  /** On a phone the list and the detail take turns, and this is the detail's. */
  Reading: boolean;
  Filter: WorkflowInboxFilter;
  Workflow: string | null;
  ShowSkipped: boolean;
  Answered: { Row: WorkflowInboxRow; Choice: string }[];
  /** The choice being sent, by question. */
  Pending: Record<string, string>;
  /** Why an answer wasn't taken, by question. */
  Failures: Record<string, string>;
  /** A choice that Enter sends. */
  Armed: { Key: string; Choice: string } | null;
  Details: Record<string, IRunDetail>;
  /** The thread the address shows beside the run, once the server has said it's gone. */
  LostPane: string | null;
  /** The pull request the address shows over the run, by its key among the run's references. */
  PullRequestKey: string | null;
  /** That pull request, or null until the picked row is known to link to it. */
  PullRequest: IPullRequestPanel | null;
  /** The issue the address shows over the run, held as the pull request is. */
  IssueKey: string | null;
  Issue: IIssuePanel | null;
  /** The threads sidebar, which makes room for the page until it's asked for. */
  SidebarShown: boolean;
  /** The workflow files show in place of the runs. */
  FilesOpen: boolean;
  Files: {
    /** The server may hold something newer than `Data`. */
    Due: boolean;
    Reading: boolean;
    /** Stays through a read that fails. */
    Data: WorkflowDefinitionFiles | null;
    Error: string | null;
  };
  /** The file being deleted. */
  Deleting: string | null;
  /** What the last delete said, until another file or the list opens. */
  Refusal: { Problems: readonly WorkflowDefinitionProblem[]; Deleted: boolean } | null;
}

export function getDefaultWorkflowsPage(
  environmentId: string,
  view: IWorkflowsView,
): Omit<IWorkflowsPage, "$Id"> {
  return {
    EnvironmentId: environmentId,
    Runs: null,
    Revision: 0,
    Error: null,
    Queue: view.Queue,
    RunOpen: view.Detail,
    AddressRun: view.Run,
    Named: view.Run,
    Picked: null,
    Picks: 0,
    Reading: view.Run !== null,
    Filter: { text: "", kind: null, sort: "oldest" },
    Workflow: null,
    ShowSkipped: false,
    Answered: [],
    Pending: {},
    Failures: {},
    Armed: null,
    Details: {},
    LostPane: null,
    PullRequestKey: view.PullRequest,
    PullRequest: null,
    IssueKey: view.Issue,
    Issue: null,
    SidebarShown: false,
    FilesOpen: view.Definitions,
    Files: { Due: true, Reading: false, Data: null, Error: null },
    Deleting: null,
    Refusal: null,
  };
}

const copyOf = (row: WorkflowInboxRow): WorkflowInboxRow =>
  JSON.parse(JSON.stringify(row)) as WorkflowInboxRow;

const detailOf = (page: IWorkflowsPage) => (runId: string) => {
  const held = page.Details[runId];
  return held === undefined
    ? null
    : { Data: held.Data, Settled: held.Data !== null || held.Error !== null || held.Missing };
};

/** What the picked row links to, which opens over it or on the web. */
export function* workflowLinks(page: IWorkflowsPage): SelectorGenerator<WorkflowInboxLinks> {
  return inboxLogic().pickedLinks(yield* workflowInbox(page), detailOf(page));
}

export function* workflowInbox(page: IWorkflowsPage): SelectorGenerator<IInbox> {
  return inboxLogic().readInbox({
    Runs: page.Runs,
    Queue: page.Queue,
    Filter: page.Filter,
    Workflow: page.Workflow,
    ShowSkipped: page.ShowSkipped,
    Named: page.Named,
    Picked: page.Picked,
    Answered: page.Answered,
    detail: detailOf(page),
  });
}

// Follows workflowRunRefreshKey in packages/client-runtime/src/workflows.ts.
function readAt(draft: IWorkflowsPage, runId: string): string {
  const run = draft.Runs?.runs.find((held) => held.runId === runId);
  return run === undefined || run.endedAt === null ? `list ${draft.Revision}` : run.updatedAt;
}

/** Reads a run's steps, and again for as long as the list moves on meanwhile. */
const readRun = action(function* readRun(draft: IWorkflowsPage, runId: string): OpenGenerator {
  draft.Details[runId] ??= {
    ReadAt: null,
    Reading: false,
    Data: null,
    Error: null,
    Missing: false,
  };
  const held = draft.Details[runId];
  if (held.Reading) return;
  while (held.ReadAt !== readAt(draft, runId)) {
    held.Reading = true;
    held.ReadAt = readAt(draft, runId);
    const [failure, detail] = yield* attempt(
      open(workflowRunEffect({ EnvironmentId: draft.EnvironmentId, RunId: runId })),
      ServerError,
    );
    held.Reading = false;
    held.Error = failure?.message ?? null;
    if (failure) {
      held.ReadAt = null;
      return;
    }
    held.Missing = detail === null;
    held.Data = detail;
    yield* followPullRequestPane(draft);
    yield* followIssuePane(draft);
  }
});

/** Keeps what shows as the pick, so the list moving under it never moves the detail, and reads it. */
function* followPick(draft: IWorkflowsPage): ActionGenerator {
  // The inbox's logic is only sure to have loaded once the runs have arrived.
  if (draft.Runs === null) return;
  let inbox = yield* select(workflowInbox, draft);
  const shown = inbox.Current ?? inbox.Selected;
  if (
    shown !== null &&
    (draft.Picked === null || (draft.Named !== null && draft.Picked.key !== shown.key))
  ) {
    draft.Picked = copyOf(shown);
    inbox = yield* select(workflowInbox, draft);
  }
  const parent = inbox.Nodes[inbox.DetailRunIds.at(-1) ?? ""]?.run.parentRunId ?? null;
  const wanted = new Set(inbox.DetailRunIds);
  if (inbox.LookUp !== null) wanted.add(inbox.LookUp);
  if (parent !== null && inbox.Nodes[parent] === undefined) wanted.add(parent);
  for (const runId of wanted) yield* handOff(readRun(draft, runId));
  yield* followPullRequestPane(draft);
  yield* followIssuePane(draft);
}

/** Reads the issue the address shows once the picked row is known to link to it. */
function* followIssuePane(draft: IWorkflowsPage): ActionGenerator {
  const key = draft.IssueKey;
  if (key === null) {
    if (draft.Issue !== null) draft.Issue = null;
    return;
  }
  if (draft.Runs === null) return;
  const { inApp } = yield* select(workflowLinks, draft);
  const reference = inApp.find((held) => samePane(runPaneOf(held), { Issue: key }));
  const target = reference === undefined ? null : referencedIssue(reference);
  if (target === null) {
    if (draft.Issue !== null) draft.Issue = null;
    return;
  }
  if (draft.Issue !== null && issueKey(draft.Issue.Reference) === issueKey(target.Reference))
    return;
  draft.Issue = yield* entity<IIssuePanel>(
    getDefaultIssuePanel(draft.EnvironmentId, target.Reference, target.Url, target.DisplayKey),
  );
  yield* showIssue(draft.Issue);
}

/** Reads the pull request the address shows once the picked row is known to link to it. */
function* followPullRequestPane(draft: IWorkflowsPage): ActionGenerator {
  if (draft.PullRequestKey === null) {
    if (draft.PullRequest !== null) draft.PullRequest = null;
    return;
  }
  if (draft.Runs === null) return;
  const { inApp } = yield* select(workflowLinks, draft);
  const reference = inApp.find((held) =>
    samePane(runPaneOf(held), { PullRequest: draft.PullRequestKey! }),
  );
  const target = reference === undefined ? null : referencedPullRequest(reference);
  if (target === null) {
    if (draft.PullRequest !== null) draft.PullRequest = null;
    return;
  }
  if (
    draft.PullRequest === null ||
    pullRequestKey(draft.PullRequest.Reference) !== pullRequestKey(target.Reference)
  )
    draft.PullRequest = yield* entity<IPullRequestPanel>(
      getDefaultPullRequestPanel(draft.EnvironmentId, target.Reference, target.Url, false),
    );
  yield* followPullRequest(draft.PullRequest);
}

/** Reads the workflow files while they show, and again for as long as they change meanwhile. */
export const readFiles = action(function* readFiles(draft: IWorkflowsPage): OpenGenerator {
  const files = draft.Files;
  if (files.Reading || (draft.Runs === null && draft.Error === null)) return;
  while (files.Due && draft.FilesOpen) {
    files.Due = false;
    files.Reading = true;
    const [failure, data] = yield* attempt(
      open(workflowFilesEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    files.Reading = false;
    files.Error = failure?.message ?? null;
    if (failure) {
      files.Due = true;
      return;
    }
    // Read before a save landed, so it would put the old text back.
    if (!files.Due) files.Data = data;
  }
});

export const Runs = action(function* Runs(
  draft: IWorkflowsPage,
  message: ResourceDeliveryOf<"Workflows/Runs">,
): ActionGenerator {
  if (isEnded(message)) return;
  if ("Error" in message) {
    draft.Error = message.Error;
    yield* handOff(readFiles(draft));
    return;
  }
  draft.Error = null;
  draft.Runs = applyWorkflowRunsUpdate(draft.Runs ?? undefined, message.Update);
  draft.Revision += 1;
  // The server sends a whole list on connecting and whenever it loads the files, never otherwise.
  if (!("_tag" in message.Update)) {
    draft.Files.Due = true;
    yield* handOff(readFiles(draft));
    const shown = draft.PullRequest;
    if (shown !== null && (shown.Error !== undefined || shown.ActivityError !== undefined))
      shown.Stale = true;
    if (draft.Issue?.Error !== undefined) yield* showIssue(draft.Issue);
  }
  yield* followPick(draft);
});

named("Workflows", { Runs });

/** Follows the server's runs, starting over with `Again`, as a restore does. */
export const openRuns = action(function* openRuns(
  draft: IWorkflowsPage,
  options: { Again?: boolean } = {},
): ActionGenerator {
  const status = yield* resourceStatus(draft, "Workflows/Runs");
  if (status.state !== "none" && options.Again !== true) return;
  draft.Pending = {};
  for (const held of Object.values(draft.Details)) {
    held.Reading = false;
    held.ReadAt = null;
  }
  draft.Files.Reading = false;
  draft.Files.Due = true;
  draft.Deleting = null;
  draft.PullRequest = null;
  draft.Issue = null;
  yield* openResource(draft, "Workflows/Runs", {
    type: "workflowRuns",
    action: Runs,
    params: { EnvironmentId: draft.EnvironmentId },
  });
});

export const closeRuns = action(function* closeRuns(draft: IWorkflowsPage): ActionGenerator {
  yield* closeResource(draft, "Workflows/Runs");
  draft.Runs = null;
  draft.PullRequest = null;
  draft.Issue = null;
  draft.Error = null;
  draft.Files.Data = null;
  draft.Files.Error = null;
  draft.Files.Due = true;
});

/** Moves an open page to what the address now says. */
export const showPlace = action(function* showPlace(
  draft: IWorkflowsPage,
  view: IWorkflowsView,
): ActionGenerator {
  draft.Queue = view.Queue;
  draft.RunOpen = view.Detail;
  if (view.Run !== draft.AddressRun) {
    draft.AddressRun = view.Run;
    draft.Named = view.Run;
    if (view.Run !== null) draft.Reading = true;
  }
  if (shownPane(view) !== null) draft.Reading = true;
  draft.PullRequestKey = view.PullRequest;
  draft.IssueKey = view.Issue;
  draft.FilesOpen = view.Definitions;
  yield* handOff(readFiles(draft));
  yield* followPick(draft);
});

function* pick(draft: IWorkflowsPage, row: WorkflowInboxRow | null): ActionGenerator {
  const { Current: before } = yield* select(workflowInbox, draft);
  draft.Picked = row === null ? null : copyOf(row);
  draft.Named = null;
  yield* followPick(draft);
  if (row === null || row.key !== before?.key) yield* leavePane(draft, row);
}

function* leavePane(draft: IWorkflowsPage, row: WorkflowInboxRow | null): ActionGenerator {
  const pane = row === null ? null : inboxLogic().rowPane(row);
  yield* publishToNearest(
    draft,
    "Workflows/Picked",
    row === null || pane === null ? { RunId: null } : { RunId: row.runId, ...pane },
  );
}

export const pickRow = action(function* pickRow(
  draft: IWorkflowsPage,
  key: string,
): ActionGenerator {
  const inbox = yield* select(workflowInbox, draft);
  draft.Armed = null;
  draft.Picks += 1;
  draft.Reading = true;
  yield* pick(draft, inbox.Queue.find((row) => row.key === key) ?? null);
});

/** Moves the pick to the next or previous stop of the list. */
export const stepPick = action(function* stepPick(
  draft: IWorkflowsPage,
  step: 1 | -1,
): ActionGenerator {
  const inbox = yield* select(workflowInbox, draft);
  const next = inboxLogic().steppedRow(draft, inbox, step);
  draft.Armed = null;
  draft.Picks += 1;
  if (next !== null) draft.Reading = true;
  yield* pick(draft, next);
});

export const changeFilter = action(function* changeFilter(
  draft: IWorkflowsPage,
  change: Partial<WorkflowInboxFilter>,
): ActionGenerator {
  Object.assign(draft.Filter, change);
  yield* followPick(draft);
});

export const chooseWorkflow = action(function* chooseWorkflow(
  draft: IWorkflowsPage,
  workflow: string | null,
): ActionGenerator {
  draft.Workflow = workflow;
  yield* followPick(draft);
});

export const toggleSkipped = action(function* toggleSkipped(
  draft: IWorkflowsPage,
): ActionGenerator {
  draft.ShowSkipped = !draft.ShowSkipped;
  yield* followPick(draft);
});

export const setReading = action(function* setReading(draft: IWorkflowsPage, reading: boolean) {
  draft.Reading = reading;
});

/** Lets go of a run a link named that isn't here. */
export const leaveNamed = action(function* leaveNamed(draft: IWorkflowsPage): ActionGenerator {
  draft.Named = null;
  draft.Reading = false;
  yield* followPick(draft);
  yield* leavePane(draft, null);
});

export const armChoice = action(function* armChoice(
  draft: IWorkflowsPage,
  armed: IWorkflowsPage["Armed"],
) {
  draft.Armed = armed;
});

export const showSidebar = action(function* showSidebar(draft: IWorkflowsPage, shown: boolean) {
  draft.SidebarShown = shown;
});

/** Lets go of what the last save and delete said once `file` isn't shown any more. */
export function* leaveFile(draft: IEnvironment, file: string | null): ActionGenerator {
  if (draft.Local.WorkflowsPage !== null) draft.Local.WorkflowsPage.Refusal = null;
  const edit = draft.Local.WorkflowDrafts[file ?? ""];
  if (file !== null && edit?.Text === null && edit.Saving === null)
    delete draft.Local.WorkflowDrafts[file];
}

/** A restore drops the saves that were out, so nothing else would end them. */
export const dropSaves = action(function* dropSaves(draft: IEnvironment) {
  for (const edit of Object.values(draft.Local.WorkflowDrafts)) edit.Saving = null;
});

/** Unsent reasons outlive the page, so they're the environment's. */
export const writeReason = action(function* writeReason(
  draft: IEnvironment,
  key: string,
  reason: string,
) {
  if (reason === "") delete draft.Local.WorkflowReasons[key];
  else draft.Local.WorkflowReasons[key] = reason;
});

/** Answers the picked question. The environment's, so leaving the page doesn't cut the request off. */
export const answerQuestion = action(function* answerQuestion(
  draft: IEnvironment,
  key: string,
  choice: string,
): OpenGenerator {
  const page = draft.Local.WorkflowsPage;
  if (page === null || page.Pending[key] !== undefined) return;
  const inbox = yield* select(workflowInbox, page);
  const ask = inbox.Selected?.ask ?? null;
  if (ask?.key !== key || !inboxLogic().isOpenAsk(inbox, page.Answered, ask)) return;
  const reason = draft.Local.WorkflowReasons[key]?.trim() ?? "";
  if (ask.view.choices.find((held) => held.value === choice)?.requireReason && reason === "") {
    page.Armed = { Key: key, Choice: choice };
    return;
  }
  // Kept as Needs you lists it, whichever view it was answered in.
  const row = copyOf(inbox.Open.find((held) => held.key === key)!);
  const { $Id: pageId, Picks: picks } = page;
  page.Armed = null;
  delete page.Failures[key];
  page.Pending[key] = choice;
  const [failure] = yield* attempt(
    open(
      answerWorkflowEffect({
        EnvironmentId: draft.EnvironmentId,
        RunId: ask.question.runId,
        Name: ask.question.name,
        Choice: choice,
        Reason: reason,
      }),
    ),
    ServerError,
  );
  const shown = draft.Local.WorkflowsPage;
  if (shown !== null) delete shown.Pending[key];
  if (failure) {
    if (shown === null) yield* toastFailure("Could not answer the question", failure);
    else shown.Failures[key] = failure.message;
    return;
  }
  delete draft.Local.WorkflowReasons[key];
  if (shown === null) return;
  shown.Answered.push({ Row: row, Choice: choice });
  // Needs you is worked through, so it moves on; All runs stays on the run, which goes on.
  if (!shown.Queue || shown.$Id !== pageId || shown.Picks !== picks) return;
  const after = yield* select(workflowInbox, shown);
  yield* pick(shown, inboxLogic().rowAfter(shown, after, key));
});

export const resumeRun = action(
  function* resumeRun(draft: IEnvironment, runId: string): OpenGenerator {
    const [failure] = yield* attempt(
      open(resumeWorkflowEffect({ EnvironmentId: draft.EnvironmentId, RunId: runId })),
      ServerError,
    );
    if (failure) yield* toastFailure("Could not resume the run", failure);
  },
  { whileRunning: "ignore" },
);

export const cancelRun = action(
  function* cancelRun(draft: IEnvironment, runId: string): OpenGenerator {
    const [failure] = yield* attempt(
      open(cancelWorkflowEffect({ EnvironmentId: draft.EnvironmentId, RunId: runId })),
      ServerError,
    );
    if (failure) yield* toastFailure("Could not cancel the run", failure);
  },
  { whileRunning: "ignore" },
);

export default createProvider<IWorkflowsPage>("WorkflowsPage");
