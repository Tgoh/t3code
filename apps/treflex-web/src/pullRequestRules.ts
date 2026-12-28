import { canPerformPullRequestAction } from "@t3tools/client-runtime/pull-request-actions";
import { applyPendingPullRequestReactions } from "@t3tools/client-runtime/pull-request-reactions";
import { isStalePullRequestReply } from "@t3tools/client-runtime/pull-request-reply";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type {
  ProjectId,
  PullRequestAction,
  PullRequestActivity,
  PullRequestActor,
  PullRequestChecksState,
  PullRequestDetail,
  PullRequestMergeMethod,
  PullRequestReaction,
  PullRequestReactionContent,
  PullRequestReviewVerdict,
  PullRequestSummary,
  PullRequestThreadComment,
  PullRequestUpdateMethod,
  ServerSettings,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import type { IWireServerConfig } from "./Infrastructure/settings";
import type { IPullRequestPanel } from "./PullRequest";
import { reviewersOf } from "./pullRequestConversation";

// Follows pullRequestDetail.logic.ts and PullRequestDetailPanel.tsx in
// apps/web/src/components/pullRequest, and actionEdit and the detail's `patch` in
// packages/client-runtime/src/state/pullRequests.ts.

export const MERGE_METHODS: Record<PullRequestMergeMethod, string> = {
  merge: "Merge",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
  "fast-forward": "Fast-forward merge",
};

export const AUTO_MERGE_METHODS: Record<PullRequestMergeMethod, string> = {
  merge: "Auto-merge (merge)",
  squash: "Auto-merge (squash and merge)",
  rebase: "Auto-merge (rebase and merge)",
  "fast-forward": "Auto-merge (fast-forward merge)",
};

export const isMergeMethod = (held: unknown): held is PullRequestMergeMethod =>
  typeof held === "string" && Object.hasOwn(MERGE_METHODS, held);

/** The first the host allows of the tab's own pick, the project's default and the last one used. */
export function mergeMethodOf(
  allowed: ReadonlyArray<PullRequestMergeMethod>,
  ...wanted: ReadonlyArray<PullRequestMergeMethod | null>
): PullRequestMergeMethod {
  return (
    wanted.find((method) => method !== null && allowed.includes(method)) ?? allowed[0] ?? "merge"
  );
}

export const projectMergeMethod = (
  config: IWireServerConfig | null,
  projectId: string,
): PullRequestMergeMethod | null =>
  config === null
    ? null
    : (resolveProjectSettings(config.settings as unknown as ServerSettings, projectId as ProjectId)
        .settings.pullRequestMergeMethod ?? null);

const QUEUE_STATES: Record<string, string> = {
  queued: "waiting",
  mergeable: "ready to merge",
  unmergeable: "cannot merge",
  locked: "locked",
};

/** How a merge the host will make by itself reads. */
export function armedLabel(detail: PullRequestDetail): string {
  const queue = detail.mergeQueue;
  if (queue)
    return `Queued (#${queue.position}, ${QUEUE_STATES[queue.state] ?? "awaiting checks"})`;
  return detail.autoMergeMethod ? AUTO_MERGE_METHODS[detail.autoMergeMethod] : "Auto-merge";
}

export type IPrimaryControl =
  | "resolve"
  | "ready"
  | "merge"
  | "enable-auto-merge"
  | "auto-merge-armed"
  | "merged"
  | "closed"
  | null;

/** The header's one prominent control, which depends on where the pull request stands. */
export function primaryControl(
  detail: PullRequestDetail,
  checks: PullRequestChecksState | null,
  can: (action: PullRequestAction) => boolean,
  mergesInStack: boolean,
): IPrimaryControl {
  if (detail.state !== "open") return detail.state;
  if (detail.mergeability === "conflicting") return "resolve";
  if (detail.isDraft) return can("ready") ? "ready" : null;
  if (detail.autoMergeEnabled) return "auto-merge-armed";
  if (mergesInStack) return null;
  if (checks !== null && checks !== "passing" && can("enable-auto-merge"))
    return "enable-auto-merge";
  return can("merge") ? "merge" : null;
}

/** Whether to offer the viewer an approval, or null where they can't give one. */
export function viewerReview(
  detail: PullRequestDetail,
  activity: PullRequestActivity | null,
): "approve" | "approved" | null {
  // Without the whole history, an approval could be missing or already taken back.
  if (activity === null || (activity.commentsTruncated && activity.currentApprovers === undefined))
    return null;
  if (sourceControlClients.get(detail.provider).omitsReviewVerdicts) return null;
  if (detail.state !== "open" || detail.isDraft) return null;
  const { capabilities, viewerPermissions } = detail;
  if (
    !capabilities.review.verdicts.includes("approve") ||
    !viewerPermissions.verdicts.includes("approve")
  )
    return null;
  const viewer = detail.viewer?.toLowerCase();
  if (viewer === undefined || detail.author?.login.toLowerCase() === viewer) return null;
  const own = reviewersOf([], activity).find(
    (reviewer) => reviewer.Actor?.login.toLowerCase() === viewer,
  );
  return own?.Outcome === "approved" && !own.Outdated ? "approved" : "approve";
}

export interface IActing {
  Action: PullRequestAction;
  MergeMethod?: PullRequestMergeMethod;
  UpdateMethod?: PullRequestUpdateMethod;
}

function withoutAutoMerge(detail: PullRequestDetail): PullRequestDetail {
  if (detail.autoMergeEnabled !== false) return detail;
  const { autoMergeMethod: _method, mergeQueue: _queue, ...rest } = detail;
  return rest;
}

/** The pull request as an action leaves it, where that doesn't depend on the host. */
export function afterAction(
  detail: PullRequestDetail,
  action: PullRequestAction,
): PullRequestDetail {
  switch (action) {
    case "close":
      return { ...detail, state: "closed" };
    case "reopen":
      return { ...detail, state: "open" };
    case "ready":
      return { ...detail, isDraft: false };
    case "draft":
      return { ...detail, isDraft: true };
    case "enable-auto-merge":
      return { ...detail, autoMergeEnabled: true };
    case "disable-auto-merge":
      return withoutAutoMerge({ ...detail, autoMergeEnabled: false });
    default:
      return detail;
  }
}

const REPLIED = [
  "title",
  "url",
  "author",
  "state",
  "isDraft",
  "mergeability",
  "additions",
  "deletions",
  "changedFiles",
  "headBranch",
  "baseBranch",
  "updatedAt",
  "mergedAt",
  "closedAt",
  "autoMergeEnabled",
  "autoMergeMethod",
  "mergeQueue",
] as const satisfies ReadonlyArray<keyof PullRequestSummary & keyof PullRequestDetail>;

/** The pull request with what the host answered an action with. */
export function withReply(detail: PullRequestDetail, reply: PullRequestSummary): PullRequestDetail {
  if (isStalePullRequestReply(detail, reply)) return detail;
  const answered = REPLIED.filter((field) => reply[field] !== undefined);
  return withoutAutoMerge({
    ...detail,
    ...Object.fromEntries(answered.map((field) => [field, reply[field]])),
  });
}

/** Whether an action changed more than its answer says: branches and permissions aren't in it. */
export const needsRead = (detail: PullRequestDetail, reply: PullRequestSummary): boolean =>
  !isStalePullRequestReply(detail, reply) &&
  ((detail.state === "closed" && reply.state === "open") ||
    (reply.headSha !== undefined && reply.headSha !== detail.headSha));

const REFUSED = "The host refused it. Check that you have write access";

export function actionFailure(
  { Action, UpdateMethod }: IActing,
  term: string,
): { Title: string; Hint: string } {
  switch (Action) {
    case "merge":
      return {
        Title: `Could not merge this ${term}`,
        Hint: "The host refused the merge. Check that you have write access, that the checks it requires have passed, and that the branch is not conflicting.",
      };
    case "ready":
      return {
        Title: "Could not mark this ready for review",
        Hint: `${REFUSED} to this repository.`,
      };
    case "draft":
      return {
        Title: "Could not convert this to a draft",
        Hint: `${REFUSED} to this repository.`,
      };
    case "close":
      return { Title: `Could not close this ${term}`, Hint: `${REFUSED}, or that you opened it.` };
    case "reopen":
      return {
        Title: `Could not reopen this ${term}`,
        Hint: `${REFUSED}, and that the branch still exists.`,
      };
    case "update-branch":
      return {
        Title: "Could not update this branch",
        Hint:
          UpdateMethod === "rebase"
            ? "The host refused it. A rebase stops at the first commit that does not apply cleanly; updating with a merge commit may still work."
            : `${REFUSED} to the branch (a fork branch also needs its author to allow edits from maintainers), and that it does not conflict with the base.`,
      };
    case "enable-auto-merge":
      return {
        Title: "Could not turn on auto-merge",
        Hint: "The host refused it. Check that this repository allows auto-merge, that you have write access, and that there is something left for it to wait on.",
      };
    case "disable-auto-merge":
      return {
        Title: "Could not turn off auto-merge",
        Hint: `${REFUSED}, and that the merge has not already happened.`,
      };
    case "revert":
      return {
        Title: `Could not open a revert ${term}`,
        Hint: `${REFUSED} and that this ${term} was merged on the host.`,
      };
    case "delete-branch":
      return {
        Title: "Could not delete this branch",
        Hint: `${REFUSED} to the source repository and that the branch has not moved since this page loaded.`,
      };
    case "approve-workflows":
      return {
        Title: "Could not approve workflows",
        Hint: "The host refused it. Check that you have Actions write access and that these workflow runs are still awaiting approval.",
      };
  }
}

const OPERATION = /^(?:Pull request|Issue) operation \w+ failed:\s*/iu;
const HOSTS = sourceControlClients.definitions
  .map((definition) => definition.label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
  .join("|");
const NOISE = [
  new RegExp(`^(${HOSTS})?\\s*(cli|api)?\\s*(command\\s*)?failed\\.?$`, "iu"),
  /^exited? with (code|status) \d+\.?$/iu,
  /^unknown error\.?$/iu,
];
const LONGEST = 320;

/** What the host said went wrong, or the hint when it said nothing a person can use. */
export function readableFailure(message: string, hint: string): string {
  const said = message.replace(OPERATION, "").trim();
  if (said === "" || NOISE.some((pattern) => pattern.test(said))) return hint;
  if (said.length <= LONGEST) return said;
  return `${said
    .slice(0, LONGEST - 1)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd()}…`;
}

/**
 * An approval stands on its own; any other review has to say something, in its summary or on lines.
 * `summaryRequired` is for a host that takes no request for changes without a summary.
 */
export const canSubmitReview = (
  verdict: PullRequestReviewVerdict,
  summary: string,
  lineComments: number,
  summaryRequired: boolean,
): boolean => {
  if (summary.trim() !== "") return true;
  if (verdict === "request-changes" && summaryRequired) return false;
  return verdict === "approve" || lineComments > 0;
};

/** A pull request's labels with some put on or taken off. */
export function withLabels(
  labels: PullRequestDetail["labels"],
  changed: IPullRequestPanel["NewLabels"],
): PullRequestDetail["labels"] {
  const held = new Set(labels.map((label) => label.name));
  return [
    ...labels.filter((label) => changed[label.name]?.Applied !== false),
    ...Object.entries(changed).flatMap(([name, { Color, Applied }]) =>
      Applied && !held.has(name) ? [{ name, color: Color }] : [],
    ),
  ];
}

/** The people asked to review, with some asked or no longer asked. `keeps` holds on to one. */
export function withReviewers(
  reviewers: ReadonlyArray<PullRequestActor>,
  people: ReadonlyArray<PullRequestActor>,
  requested: boolean,
  keeps: (login: string) => boolean = () => false,
): ReadonlyArray<PullRequestActor> {
  const loginOf = (actor: PullRequestActor) => actor.login.toLowerCase();
  if (!requested) {
    const dropped = new Set(people.map(loginOf));
    return reviewers.filter((actor) => !dropped.has(loginOf(actor)) || keeps(loginOf(actor)));
  }
  const held = new Set(reviewers.map(loginOf));
  return [
    ...reviewers,
    ...people
      .filter((person) => !held.has(loginOf(person)))
      .map(({ login, name, avatarUrl }) => ({ login, name, avatarUrl })),
  ];
}

/** The pull request as the changes still being saved leave it. */
export function withUnsaved(
  detail: PullRequestDetail,
  {
    Acting,
    NewTitle,
    NewBody,
    NewLabels,
  }: Pick<IPullRequestPanel, "Acting" | "NewTitle" | "NewBody" | "NewLabels">,
): PullRequestDetail {
  const acted = Acting === null ? detail : afterAction(detail, Acting.Action);
  const labelled = Object.keys(NewLabels).length > 0;
  if (NewTitle === null && NewBody === null && !labelled) return acted;
  return {
    ...acted,
    title: NewTitle ?? acted.title,
    body: NewBody?.Text ?? acted.body,
    labels: labelled ? withLabels(acted.labels, NewLabels) : acted.labels,
  };
}

interface IPendingReaction {
  Reacted: boolean;
  Saved: boolean;
  /** Tells this press from a later one of the same reaction. */
  Press: number;
}

export type IReacting = Record<
  string,
  Partial<Record<PullRequestReactionContent, IPendingReaction>>
>;

/** The reactions with the presses the host hasn't listed yet. */
export const shownReactions = (
  reactions: ReadonlyArray<PullRequestReaction>,
  pending: IReacting[string] | undefined,
): ReadonlyArray<PullRequestReaction> =>
  applyPendingPullRequestReactions(
    reactions,
    new Map(
      Object.entries(pending ?? {}).map(([content, { Reacted }]) => [
        content as PullRequestReactionContent,
        { reacted: Reacted },
      ]),
    ),
  );

/** Drops the saved presses that the host's own list now shows. */
export function unsettledReactions(
  reacting: IReacting,
  activity: {
    comments: readonly Pick<PullRequestThreadComment, "id" | "reactions">[];
    reviewThreads: readonly {
      comments: readonly Pick<PullRequestThreadComment, "id" | "reactions">[];
    }[];
  },
  loaded: readonly Pick<PullRequestThreadComment, "id" | "reactions">[] = [],
): IReacting {
  if (Object.keys(reacting).length === 0) return reacting;
  const comments = [
    ...activity.comments,
    ...activity.reviewThreads.flatMap((thread) => thread.comments),
    ...loaded,
  ];
  const listed = (id: string, content: string) =>
    comments
      .find((comment) => comment.id === id)
      ?.reactions?.find((reaction) => reaction.content === content)?.viewerHasReacted === true;
  const kept = Object.entries(reacting).map(
    ([id, pending]) =>
      [
        id,
        Object.fromEntries(
          Object.entries(pending).filter(
            ([content, { Saved, Reacted }]) => !Saved || listed(id, content) !== Reacted,
          ),
        ),
      ] as const,
  );
  return Object.fromEntries(kept.filter(([, pending]) => Object.keys(pending).length > 0));
}

/** The actions the viewer may take now. */
export const actionsOf =
  (detail: PullRequestDetail, allowed: boolean) =>
  (action: PullRequestAction): boolean =>
    allowed && canPerformPullRequestAction(detail, action);
