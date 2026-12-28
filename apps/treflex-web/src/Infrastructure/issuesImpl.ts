import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  request,
  requestGuarded,
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each command
  RpcPermissionGuard,
} from "@t3tools/client-runtime/rpc";
import { IssueTrackerKind, ProjectId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { implementation, type ResourceImplementation } from "treflex";

import { errorText } from "../errorText";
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
import { isServerError, serverFailure } from "./serverError";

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

const lastWrite = new Map<string, Promise<unknown>>();

/**
 * Sends a change once the ones before it are answered, so a tracker applies them in order. An
 * answer this client can't read is a failure like any other: thrown as a bug, it would leave the
 * control that sent the change waiting for good.
 */
function write<E>(...args: Parameters<typeof inEnvironment<void, E>>): Promise<void> {
  const [environmentId] = args;
  const send = () =>
    inEnvironment(...args).catch((error: unknown) => {
      throw isServerError(error) ? error : serverFailure(errorText(error), { cause: error });
    });
  const sent = (lastWrite.get(environmentId) ?? Promise.resolve()).then(send, send);
  lastWrite.set(environmentId, sent);
  return sent;
}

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

const connectionStates = Stream.unwrap(
  EnvironmentSupervisor.EnvironmentSupervisor.pipe(
    Effect.map((supervisor) => SubscriptionRef.changes(supervisor.state)),
  ),
);

export const issueLook: ResourceImplementation<"issueLook"> = (params, r) => {
  const { EnvironmentId, Reference, Summaries } = params;
  const held = knownIssue(EnvironmentId, Reference);
  const show = (look: IIssueLook) => r.expose(look);
  held.Show.add(show);
  r.signal.addEventListener("abort", () => held.Show.delete(show));
  if (held.Look !== null) show(held.Look);
  // Rows of one issue share the read, so it isn't tied to the row that began it. One that fails
  // leaves the row as the link names it.
  const refresh = () => {
    if (Date.now() - held.ReadAt < FRESH_MS) return;
    held.Reading ??= readLook(EnvironmentId, Reference, Summaries)
      .then(
        (look) => {
          if (look !== null) learn(held, look);
        },
        () => {},
      )
      .finally(() => {
        held.Reading = null;
      });
  };
  return followLive(r, EnvironmentId, connectionStates, ({ phase }) =>
    Effect.sync(() => {
      if (phase === "connected") refresh();
    }),
  );
};
