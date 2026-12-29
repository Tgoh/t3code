import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  request,
  requestGuarded,
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each command
  RpcPermissionGuard,
} from "@t3tools/client-runtime/rpc";
import { type IssueState, IssueTrackerKind, ProjectId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { implementation, type ResourceImplementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import { followLive } from "./followItems";
import {
  commentOnIssueEffect,
  type IIssueLook,
  type IIssueReference,
  issueCandidatesEffect,
  issueCommentsEffect,
  issueDetailEffect,
  issueLinkedThreadsEffect,
  moveIssueEffect,
  reactOnIssueEffect,
  updateIssueEffect,
} from "./issues";
import { orderedWrites } from "./orderedWrites";

const refOf = ({ ProjectId: projectId, Tracker, Host, Scope, Key }: IIssueReference) => ({
  projectId: ProjectId.make(projectId),
  tracker: IssueTrackerKind.make(Tracker),
  host: Host,
  scope: Scope,
  key: Key,
});

const FRESH_MS = 30_000;

interface IKnownIssue {
  Look: IIssueLook | null;
  ReadAt: number;
  Reading: Promise<void> | null;
  Show: Set<(look: IIssueLook) => void>;
}

const known = new Map<string, IKnownIssue>();

function knownIssue(environmentId: string, reference: IIssueReference): IKnownIssue {
  const { ProjectId: projectId, Tracker, Host, Scope, Key } = reference;
  const key = JSON.stringify([environmentId, projectId, Tracker, Host, Scope, Key]);
  const held = known.get(key) ?? {
    Look: null,
    ReadAt: Number.NEGATIVE_INFINITY,
    Reading: null,
    Show: new Set(),
  };
  known.set(key, held);
  return held;
}

function learn(held: IKnownIssue, look: IIssueLook): void {
  held.Look = look;
  held.ReadAt = Date.now();
  for (const show of held.Show) show(look);
}

// Follows linked and queryForLink in packages/client-runtime/src/state/issues.ts.
const readLook = (
  environmentId: string,
  reference: IIssueReference,
  summaries: boolean,
): Promise<IIssueLook | null> => {
  const { key, ...scope } = refOf(reference);
  return summaries && reference.Tracker === "gitlab"
    ? inEnvironment(
        environmentId,
        request(WS_METHODS.issuesSummaries, { ...scope, keys: [key] }),
      ).then((found) => found.find((issue) => issue.key === key) ?? null)
    : inEnvironment(environmentId, request(WS_METHODS.issuesDetail, { ...scope, key }));
};

const allowed = Effect.provideService(RpcPermissionGuard, { authorize: () => Effect.void });

const write = orderedWrites();

export const issueImplementations = [
  implementation(issueDetailEffect, async ({ EnvironmentId, Reference, Refresh }) => {
    const detail = await inEnvironment(
      EnvironmentId,
      request(WS_METHODS.issuesDetail, {
        ...refOf(Reference),
        ...(Refresh ? { refresh: true } : {}),
      }),
    );
    learn(knownIssue(EnvironmentId, Reference), detail);
    return detail;
  }),
  implementation(issueCommentsEffect, ({ EnvironmentId, Reference, Cursor }) =>
    inEnvironment(
      EnvironmentId,
      request(WS_METHODS.issuesComments, { ...refOf(Reference), cursor: Cursor }),
    ),
  ),
  implementation(issueLinkedThreadsEffect, async ({ EnvironmentId, Reference }) => {
    const { projectId: _, ...key } = refOf(Reference);
    const found = await inEnvironment(EnvironmentId, request(WS_METHODS.issuesLinkedThreads, key));
    return found.threads;
  }),
  implementation(issueCandidatesEffect, ({ EnvironmentId, Reference, Query }) => {
    const { key: _, ...scope } = refOf(Reference);
    return inEnvironment(
      EnvironmentId,
      request(WS_METHODS.issuesCandidates, {
        ...scope,
        ...(Query === null ? {} : { query: Query }),
      }),
    );
  }),
  implementation(commentOnIssueEffect, ({ EnvironmentId, Reference, Input }) =>
    write(
      EnvironmentId,
      requestGuarded(WS_METHODS.issuesComment, { ...refOf(Reference), ...Input }).pipe(allowed),
    ),
  ),
  implementation(updateIssueEffect, ({ EnvironmentId, Reference, Input }) =>
    write(
      EnvironmentId,
      requestGuarded(WS_METHODS.issuesUpdate, { ...refOf(Reference), ...Input }).pipe(allowed),
    ),
  ),
  implementation(moveIssueEffect, ({ EnvironmentId, Reference, State }) =>
    write(
      EnvironmentId,
      requestGuarded(WS_METHODS.issuesSetState, { ...refOf(Reference), state: State }).pipe(
        allowed,
      ),
    ),
  ),
  implementation(reactOnIssueEffect, ({ EnvironmentId, Reference, Input }) =>
    write(
      EnvironmentId,
      requestGuarded(WS_METHODS.issuesReact, { ...refOf(Reference), ...Input }).pipe(allowed),
    ),
  ),
];

export const connectionStates = Stream.unwrap(
  EnvironmentSupervisor.EnvironmentSupervisor.pipe(
    Effect.map((supervisor) => SubscriptionRef.changes(supervisor.state)),
  ),
);

/**
 * Reads an issue again unless it's fresh. What shows it shares the read, so it isn't tied to the row
 * that began it. One that fails leaves the row as the link names it.
 */
function refreshLook(
  environmentId: string,
  reference: IIssueReference,
  summaries: boolean,
): Promise<void> {
  const held = knownIssue(environmentId, reference);
  if (Date.now() - held.ReadAt < FRESH_MS) return Promise.resolve();
  held.Reading ??= readLook(environmentId, reference, summaries)
    .then(
      (look) => {
        if (look !== null) learn(held, look);
      },
      () => {},
    )
    .finally(() => {
      held.Reading = null;
    });
  return held.Reading;
}

export const issueLook: ResourceImplementation<"issueLook"> = (params, r) => {
  const { EnvironmentId, Reference, Summaries } = params;
  const held = knownIssue(EnvironmentId, Reference);
  const show = (look: IIssueLook) => r.expose(look);
  held.Show.add(show);
  r.signal.addEventListener("abort", () => held.Show.delete(show));
  if (held.Look !== null) show(held.Look);
  return followLive(r, EnvironmentId, connectionStates, ({ phase }) =>
    Effect.sync(() => {
      if (phase === "connected") void refreshLook(EnvironmentId, Reference, Summaries);
    }),
  );
};

const READS_AT_ONCE = 4;

// Follows sidebarStates in packages/client-runtime/src/state/issues.ts.
/** Reads only as far as the first open issue, which decides the state, and on again once it closes. */
export const issuesState: ResourceImplementation<"issuesState"> = (params, r) => {
  const { EnvironmentId, References, Summaries } = params;
  const issues = References.map((reference) => ({
    Reference: reference,
    Known: knownIssue(EnvironmentId, reference),
    Asked: false,
    Reading: false,
  }));
  let connected = false;
  const state = (): IssueState | null => {
    let reading = 0;
    let missing = false;
    let first: IssueState | undefined;
    let incomplete: IssueState | undefined;
    for (const issue of issues) {
      if (connected && !issue.Asked) {
        issue.Asked = true;
        issue.Reading = true;
        void refreshLook(EnvironmentId, issue.Reference, Summaries).then(() => {
          issue.Reading = false;
          show();
        });
      }
      const held = issue.Known.Look?.state;
      if (held?.category === "open") return held;
      if (held === undefined) {
        missing = true;
        if (issue.Reading && (reading += 1) === READS_AT_ONCE) return null;
      } else {
        first ??= held;
        if (held.closeReason && held.closeReason !== "completed") incomplete ??= held;
      }
    }
    return missing ? null : (incomplete ?? first ?? null);
  };
  const show = () => {
    if (!r.signal.aborted) r.expose(state());
  };
  for (const { Known } of issues) Known.Show.add(show);
  r.signal.addEventListener("abort", () => {
    for (const { Known } of issues) Known.Show.delete(show);
  });
  show();
  return followLive(r, EnvironmentId, connectionStates, ({ phase }) =>
    Effect.sync(() => {
      connected = phase === "connected";
      if (!connected) return;
      for (const issue of issues) issue.Asked = false;
      show();
    }),
  );
};
