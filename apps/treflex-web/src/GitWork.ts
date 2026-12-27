import {
  type DefaultBranchConfirmableAction,
  requiresDefaultBranchConfirmation,
} from "@t3tools/client-runtime/state/vcs";
import type { GitStackedAction } from "@t3tools/contracts";
import {
  answer,
  askKind,
  type AskOf,
  attempt,
  type Entity,
  generateGuid,
  getData,
  type ActionGenerator,
  type AskId,
  type OpenGenerator,
  type SelectorGenerator,
  open,
  publishToNearest,
  select,
  startTimer,
  stopTimer,
  named,
  action,
} from "treflex";
import { createProvider } from "treflex-solid";

import { type ICheckout, type IThreadPart, checkout as threadCheckout } from "./checkout";
import { ServerError } from "./Infrastructure/serverError";
import { sendThreadCommand } from "./Infrastructure/commandEffects";
import { toast } from "./Infrastructure/toasts";
import {
  gitActionEffect,
  type IGitActionResult,
  openWithEditorEffect,
  pullEffect,
} from "./Infrastructure/sourceControlEffects";

declare module "treflex" {
  interface MessageRegistry {
    /** With `WorktreePath`, the draft also moves to that folder, null being the project's own. */
    "Draft/BranchMoved": { ThreadId: string; Branch: string; WorktreePath?: string | null };
  }
}

// Follows GIT_ACTION_SUCCESS_VISIBLE_MS in apps/web/src/components/GitActionsControl.logic.ts.
export const NOTICE_VISIBLE_MS = 10_000;

/** A finished action's result, shown in the quick action's row as stock's inline success is. */
export interface IGitNotice {
  Title: string;
  Description: string | null;
  Url: string | null;
}

export interface IDefaultBranchConfirm {
  Action: DefaultBranchConfirmableAction;
  Branch: string;
  IncludesCommit: boolean;
}

export type IDefaultBranchChoice = "continue" | "featureBranch";

const ConfirmDefaultBranch = askKind<IDefaultBranchConfirm, IDefaultBranchChoice>(
  "Git/DefaultBranch",
);

export interface IActionContext {
  RefName: string | null;
  IsDefaultRef: boolean;
  HasWorkingTreeChanges: boolean;
  /** The host's short name for a pull request, such as "PR" or "MR". */
  ChangeRequest: string;
}

export interface IGitActionAsk {
  Action: GitStackedAction;
  CommitMessage: string | null;
  FilePaths: string[] | null;
  FeatureBranch: boolean;
  /** The branch the person saw when they chose the action; the server refuses if it moved. */
  ExpectedBranch: string | null;
}

/** The commit dialog's choices, which outlive the dialog so a failed commit can be retried. */
export interface ICommitSelection {
  Message: string;
  Excluded: string[];
  /** The ref the exclusions were picked on: they lapse once the checkout is elsewhere. */
  Branch: string | null;
}

export const Notice = action(function* runNotice(draft: IGitWork): ActionGenerator {
  yield* stopTimer(Notice, draft);
  draft.Notice = null;
});

export interface IGitWork extends IThreadPart<IGitWork> {
  Notice: IGitNotice | null;
  Commit: ICommitSelection;
}

const emptyCommit = (): ICommitSelection => ({ Message: "", Excluded: [], Branch: null });

export function getDefaultGitWork(environmentId: string, threadId: string): Omit<IGitWork, "$Id"> {
  return { EnvironmentId: environmentId, ThreadId: threadId, Notice: null, Commit: emptyCommit() };
}

const includesCommit = ({ Action, FeatureBranch }: IGitActionAsk, context: IActionContext) =>
  (Action === "commit" || Action === "commit_push" || Action === "commit_push_pr") &&
  (Action === "commit" || context.HasWorkingTreeChanges || FeatureBranch);

/**
 * Moves the thread, or the draft of a new one, to `branch`, and to another folder when `to` names
 * one; throws the server's refusal.
 */
export function* moveThreadBranch(
  draft: Pick<ICheckout, "EnvironmentId" | "ThreadId"> & Entity<any>,
  branch: string,
  to: { WorktreePath?: string | null } = {},
): OpenGenerator {
  const { EnvironmentId, ThreadId } = draft;
  const session = (yield* getData(draft, "Selection"))?.ThreadSessions[ThreadId];
  if (session?.NewThreadProjectId != null) {
    yield* publishToNearest(draft, "Draft/BranchMoved", { ThreadId, Branch: branch, ...to });
    return;
  }
  yield* open(
    sendThreadCommand(EnvironmentId, ThreadId, { Kind: "branch", Branch: branch, ...to }),
  );
}

function* showNotice(draft: IGitWork, notice: IGitNotice): ActionGenerator {
  yield* stopTimer(Notice, draft);
  draft.Notice = notice;
  yield* startTimer(Notice, draft, { everyMs: NOTICE_VISIBLE_MS });
}

// Follows the error toasts in apps/web/src/components/GitActionsControl.tsx, which stay until
// dismissed (`resolveGitActionResultToastTiming`).
const failed = (draft: IGitWork, title: string, description: string) =>
  toast({
    Kind: "error",
    Title: title,
    Description: description,
    Thread: { EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId },
    Sticky: true,
  });

export function* dismissNotice(draft: IGitWork): ActionGenerator {
  yield* stopTimer(Notice, draft);
  draft.Notice = null;
}

export const openEditor = action(function* openEditor(
  draft: IGitWork,
  editor: string | null,
): OpenGenerator {
  const checkout = yield* select(threadCheckout, draft);
  if (checkout === null) return;
  if (editor === null) {
    yield* toast({
      Kind: "error",
      Title: "No editor found",
      Description: `No editor on this machine can open ${checkout.Cwd}.`,
      Thread: { EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId },
    });
    return;
  }
  const [failure] = yield* attempt(
    open(
      openWithEditorEffect({
        EnvironmentId: checkout.EnvironmentId,
        Cwd: checkout.Cwd,
        Editor: editor,
      }),
    ),
    ServerError,
  );
  if (failure) {
    yield* toast({
      Kind: "error",
      Title: "Unable to open editor",
      Description: failure.message,
      Thread: { EnvironmentId: draft.EnvironmentId, ThreadId: draft.ThreadId },
    });
  }
});

/**
 * Follows runGitActionWithToast in apps/web/src/components/GitActionsControl.tsx: a push or pull
 * request from the default branch waits for the person to confirm it first.
 */
export const runGitAction = action(
  function* runGitAction(
    draft: IGitWork,
    request: IGitActionAsk,
    context: IActionContext,
  ): OpenGenerator {
    yield* run(draft, request, context);
  },
  { whileRunning: "ignore" },
);

/** Returns what the server answered, or null when the person backed out or it refused. */
function* run(
  draft: IGitWork,
  request: IGitActionAsk,
  context: IActionContext,
): OpenGenerator<IGitActionResult | null> {
  const action = request.Action;
  let featureBranch = request.FeatureBranch;
  let expectedBranch = request.ExpectedBranch;
  if (
    !featureBranch &&
    context.RefName !== null &&
    requiresDefaultBranchConfirmation(action, context.IsDefaultRef) &&
    action !== "commit"
  ) {
    const choice = yield* ConfirmDefaultBranch.ask(draft, {
      Action: action,
      Branch: context.RefName,
      IncludesCommit: includesCommit(request, context),
    });
    if (choice === undefined) return null;
    featureBranch = choice === "featureBranch";
    expectedBranch = context.RefName;
  }
  const checkout = yield* select(threadCheckout, draft);
  if (checkout === null) return null;
  yield* dismissNotice(draft);
  const actionId = yield* generateGuid();
  const [failure, outcome] = yield* attempt(
    open(
      gitActionEffect({
        EnvironmentId: checkout.EnvironmentId,
        Cwd: checkout.Cwd,
        ActionId: actionId,
        Action: action,
        CommitMessage: request.CommitMessage,
        FeatureBranch: featureBranch,
        ExpectedBranch: expectedBranch,
        FilePaths: request.FilePaths,
        ThreadId: checkout.IsDraft ? null : checkout.ThreadId,
      }),
    ),
    ServerError,
  );
  if (failure) {
    yield* failed(draft, "Action failed", failure.message);
    return null;
  }
  if ("Failed" in outcome) {
    yield* failed(draft, "Action failed", outcome.Failed);
    return outcome;
  }
  if (!("Cancelled" in outcome)) {
    yield* showNotice(draft, {
      Title: outcome.PrCreated ? `Created ${context.ChangeRequest}` : outcome.Title,
      Description: outcome.PrCreated ? null : outcome.Description,
      Url: outcome.PrUrl,
    });
  }
  if (outcome.Branch !== null) {
    const [unsent] = yield* attempt(moveThreadBranch(draft, outcome.Branch), ServerError);
    if (unsent) yield* failed(draft, "Failed to switch ref.", unsent.message);
  }
  return outcome;
}

/**
 * The commit dialog's submit, following runDialogAction and featureCommitSelection in
 * apps/web/src/components/GitActionsControl.tsx: the message comes back if the commit fails, and
 * the exclusions clear only once a commit is created.
 */
export const commitFromDialog = action(
  function* commitFromDialog(
    draft: IGitWork,
    featureBranch: boolean,
    listed: readonly string[],
    context: IActionContext,
  ): OpenGenerator {
    const message = draft.Commit.Message.trim();
    draft.Commit.Message = "";
    const excluded = new Set(commitExcluded(draft.Commit, context.RefName));
    const submitted = [...draft.Commit.Excluded];
    const selected = listed.filter((path) => !excluded.has(path));
    const result = yield* run(
      draft,
      {
        Action: "commit",
        CommitMessage: message === "" ? null : message,
        FilePaths: selected.length === listed.length ? null : selected,
        FeatureBranch: featureBranch,
        ExpectedBranch: context.RefName,
      },
      context,
    );
    const unchanged =
      draft.Commit.Excluded.length === submitted.length &&
      draft.Commit.Excluded.every((path, index) => path === submitted[index]);
    if (result !== null && "CommitCreated" in result && result.CommitCreated) {
      if (unchanged) draft.Commit.Excluded = [];
      return;
    }
    if (message !== "" && draft.Commit.Message === "") draft.Commit.Message = message;
    if (result !== null && "Failed" in result && unchanged && featureBranch) {
      draft.Commit.Branch = result.CreatedBranch;
    }
  },
  { whileRunning: "ignore" },
);

/** The files left out of the commit on `refName`. */
export const commitExcluded = (
  selection: ICommitSelection,
  refName: string | null,
): readonly string[] => (selection.Branch === refName ? selection.Excluded : []);

export const setCommitMessage = action(function* setCommitMessage(
  draft: IGitWork,
  message: string,
): ActionGenerator {
  draft.Commit.Message = message;
});

export const toggleCommitFile = action(function* toggleCommitFile(
  draft: IGitWork,
  path: string,
  refName: string | null,
): ActionGenerator {
  const held = commitExcluded(draft.Commit, refName);
  draft.Commit.Branch = refName;
  draft.Commit.Excluded = held.includes(path)
    ? held.filter((excluded) => excluded !== path)
    : [...held, path];
});

/** Closing the dialog without committing forgets its choices, as stock's does. */
export const clearCommit = action(function* clearCommit(draft: IGitWork): ActionGenerator {
  draft.Commit = emptyCommit();
});

export function* defaultBranchConfirm(
  draft: IGitWork,
): SelectorGenerator<AskOf<typeof ConfirmDefaultBranch> | null> {
  return (yield* ConfirmDefaultBranch.pending(draft))[0] ?? null;
}

/** The confirm dialog's answer; no choice cancels. */
export const chooseDefaultBranch = action(function* chooseDefaultBranch(
  _draft: IGitWork,
  askId: AskId<IDefaultBranchChoice>,
  choice?: IDefaultBranchChoice,
): ActionGenerator {
  yield* answer(askId, choice);
});

export const pull = action(
  function* pull(draft: IGitWork): OpenGenerator {
    const checkout = yield* select(threadCheckout, draft);
    if (checkout === null) return;
    yield* dismissNotice(draft);
    const [failure, result] = yield* attempt(
      open(pullEffect({ EnvironmentId: checkout.EnvironmentId, Cwd: checkout.Cwd })),
      ServerError,
    );
    if (failure) {
      yield* failed(draft, "Pull failed", failure.message);
      return;
    }
    yield* showNotice(draft, {
      Title: result.Pulled ? "Pulled" : "Already up to date",
      Description: result.Pulled
        ? `Updated ${result.RefName} from ${result.Upstream ?? "upstream"}`
        : `${result.RefName} is already synchronized.`,
      Url: null,
    });
  },
  { whileRunning: "ignore" },
);

named("Git", { Notice });

export default createProvider<IGitWork>("GitWork");
