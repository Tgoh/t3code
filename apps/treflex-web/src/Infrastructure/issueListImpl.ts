import { request } from "@t3tools/client-runtime/rpc";
import { SavedViewIdentity } from "@t3tools/client-runtime/saved-views";
import { type IssueCandidates, IssueTrackerKind, ProjectId, WS_METHODS } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { implementation, type ResourceImplementation } from "treflex";

import {
  issueListPreferences,
  IssueListPreferencesSchema,
  readIssueListPreferences,
  writeIssueListPreferences,
} from "../stockFiles";
import { inEnvironment } from "./commandsImpl";
import {
  issueChoicesEffect,
  issueListEffect,
  storedIssuePreferencesEffect,
  storedIssueViewsEffect,
  storeIssuePreferencesEffect,
  storeIssueViewsEffect,
} from "./issueList";
import { isServerError } from "./serverError";
import { onReturn } from "./sourceControl";

// Stock's key and shape, in apps/web/src/components/issue/issueSavedViews.ts.
const VIEWS_KEY = "t3.issues.savedViews";
const decodeViews = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({ ...SavedViewIdentity.fields, preferences: IssueListPreferencesSchema }),
  ),
);

const byName = <T>(items: T[], nameOf: (item: T) => string): T[] =>
  [...new Map(items.toReversed().map((item) => [nameOf(item), item])).values()].toSorted(
    (left, right) => nameOf(left).localeCompare(nameOf(right)),
  );

export const issueListImplementations = [
  implementation(issueListEffect, ({ EnvironmentId, Input }) =>
    inEnvironment(EnvironmentId, request(WS_METHODS.issuesList, Input)),
  ),
  // Follows createMergedIssueCandidatesAtoms in packages/client-runtime/src/state/issues.ts.
  implementation(issueChoicesEffect, async ({ EnvironmentId, Scopes, Query }) => {
    const reads = await Promise.allSettled(
      Scopes.map((scope) =>
        inEnvironment(
          EnvironmentId,
          request(WS_METHODS.issuesCandidates, {
            projectId: ProjectId.make(scope.ProjectId),
            tracker: IssueTrackerKind.make(scope.Tracker),
            host: scope.Host,
            scope: scope.Scope,
            ...(Query === null ? {} : { query: Query }),
          }),
        ),
      ),
    );
    const found: IssueCandidates[] = [];
    let failure: string | null = null;
    for (const read of reads) {
      if (read.status === "fulfilled") found.push(read.value);
      else if (isServerError(read.reason)) failure ??= read.reason.message;
      else throw read.reason;
    }
    return {
      labels: byName(
        found.flatMap((read) => read.labels),
        (label) => label.name,
      ),
      assignees: byName(
        found.flatMap((read) => read.assignees),
        (actor) => actor.login,
      ),
      truncated: found.some((read) => read.truncated),
      Error: failure,
      Searchable: Scopes.filter((_scope, index) => {
        const read = reads[index]!;
        return read.status === "fulfilled" && read.value.assigneeSearch === true;
      }),
    };
  }),
  implementation(storedIssueViewsEffect, () => {
    try {
      const held = decodeViews(JSON.parse(localStorage.getItem(VIEWS_KEY) ?? "[]"));
      return Option.getOrElse(held, () => []).map(({ id, name, preferences }) => ({
        Id: id,
        Name: name,
        Preferences: issueListPreferences(preferences),
      }));
    } catch {
      return [];
    }
  }),
  implementation(storeIssueViewsEffect, ({ Views }) => {
    const views = Views.map(({ Id, Name, Preferences }) => ({
      id: Id,
      name: Name,
      preferences: issueListPreferences(Preferences),
    }));
    try {
      localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
      return true;
    } catch {
      return false;
    }
  }),
  implementation(storedIssuePreferencesEffect, () => readIssueListPreferences()),
  implementation(storeIssuePreferencesEffect, ({ Preferences }) =>
    writeIssueListPreferences(Preferences),
  ),
];

// Follows apps/web/src/hooks/useLiveRefresh.ts.
const EVERY_MS = 5 * 60_000;
const IDLE_AFTER_MS = 6 * 60_000;
const RETURN_EVERY_MS = 10_000;
const INTERACTIONS = ["pointerdown", "pointermove", "keydown", "wheel"] as const;

export const issueListDue: ResourceImplementation<"issueListDue"> = (_params, r) => {
  let interactedAt = Date.now();
  let dueAt = interactedAt;
  const due = () => {
    dueAt = Date.now();
    void r.emit({});
  };
  const interacted = () => {
    interactedAt = Date.now();
  };
  const timer = setInterval(() => {
    if (document.visibilityState === "visible" && Date.now() - interactedAt < IDLE_AFTER_MS) due();
  }, EVERY_MS);
  const stopReturns = onReturn(() => {
    interacted();
    if (Date.now() - dueAt >= RETURN_EVERY_MS) due();
  });
  for (const event of INTERACTIONS)
    document.addEventListener(event, interacted, { passive: true, signal: r.signal });
  r.signal.addEventListener("abort", () => {
    clearInterval(timer);
    stopReturns();
  });
};
