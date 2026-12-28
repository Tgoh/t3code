import type {
  PullRequestCheck,
  PullRequestChecksState,
  PullRequestCheckStatus,
} from "@t3tools/contracts";

// Follows summarizePullRequestChecks and pullRequestChecksState in
// apps/web/src/components/pullRequest/pullRequestPresentation.tsx, and groupPullRequestChecks in
// pullRequestDetail.logic.ts beside it.

const isWorkflowApproval = (check: Pick<PullRequestCheck, "status" | "url">) =>
  check.status === "action-required" &&
  check.url !== null &&
  /\/actions\/runs\/\d+(?:\/|$)/u.test(check.url);

const LABELS: Record<PullRequestCheckStatus, string> = {
  pending: "Running",
  "action-required": "Awaiting action",
  success: "Passed",
  failure: "Failed",
  cancelled: "Cancelled",
  skipped: "Skipped",
  neutral: "Neutral",
};

export const checkLabel = (check: Pick<PullRequestCheck, "status" | "url">): string =>
  isWorkflowApproval(check) ? "Awaiting approval" : LABELS[check.status];

/** The checks as one state, or null when there are none or all were skipped. */
export function checksState(
  checks: ReadonlyArray<PullRequestCheck>,
): PullRequestChecksState | null {
  const statuses = new Set(checks.map((check) => check.status));
  if (statuses.has("failure") || statuses.has("cancelled")) return "failing";
  if (statuses.has("pending") || statuses.has("action-required")) return "pending";
  return statuses.has("success") ? "passing" : null;
}

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function checksSummary(checks: ReadonlyArray<PullRequestCheck>): string {
  const total = checks.length;
  if (total === 0) return "No checks reported";
  const count = (...statuses: PullRequestCheckStatus[]) =>
    checks.filter((check) => statuses.includes(check.status)).length;
  const failed = count("failure", "cancelled");
  if (failed > 0) return `${failed} of ${total} failing`;
  const approvals = checks.filter(isWorkflowApproval).length;
  const actions = count("action-required") - approvals;
  if (approvals > 0 && actions > 0)
    return `${counted(approvals, "workflow")} and ${counted(actions, "check")} awaiting action`;
  if (approvals > 0) return `${counted(approvals, "workflow")} awaiting approval`;
  if (actions > 0) return `${counted(actions, "check")} awaiting action`;
  const pending = count("pending");
  if (pending > 0) return `${pending} of ${total} running`;
  const passed = count("success");
  return passed === total ? "All checks passed" : `${passed} of ${total} passing`;
}

/** The checks with those that need someone first, then those running. */
export function groupChecks(checks: ReadonlyArray<PullRequestCheck>) {
  const having = (...statuses: PullRequestCheckStatus[]) =>
    checks.filter((check) => statuses.includes(check.status));
  return {
    Unfinished: [...having("failure", "cancelled", "action-required"), ...having("pending")],
    Finished: having("success", "skipped", "neutral"),
  };
}
