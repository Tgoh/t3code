import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  request,
  requestGuarded,
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each command
  RpcPermissionGuard,
  subscribe,
} from "@t3tools/client-runtime/rpc";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import {
  appendPullRequestRefreshLog,
  EMPTY_PULL_REQUEST_REFRESH_LOG,
  pullRequestRefreshMatchesRef,
} from "@t3tools/client-runtime/state/pull-requests";
import { ProjectId, PullRequestOperationError, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { implementation, type ResourceImplementation } from "treflex";

import { errorText } from "../errorText";
import { inEnvironment, onceConnected } from "./commandsImpl";
import { layerHttpClient } from "./connection";
import { followLive } from "./followItems";
import {
  actOnPullRequestEffect,
  commentOnPullRequestEffect,
  editPullRequestCommentEffect,
  forgetPullRequestEffect,
  type IPullRequestReference,
  labelPullRequestEffect,
  pullRequestActivityEffect,
  pullRequestArtifactsEffect,
  pullRequestBreakdownEffect,
  pullRequestChecksEffect,
  pullRequestDetailEffect,
  pullRequestDiffEffect,
  pullRequestFileContentsEffect,
  pullRequestFilesViewedEffect,
  pullRequestLabelsEffect,
  pullRequestMentionsEffect,
  pullRequestReviewersEffect,
  pullRequestStackEffect,
  pullRequestSummaryEffect,
  pullRequestThreadCommentsEffect,
  reactOnPullRequestEffect,
  replyOnPullRequestEffect,
  requestPullRequestReviewersEffect,
  resolvePullRequestThreadEffect,
  reviewPullRequestEffect,
  tickPullRequestFilesEffect,
  tickPullRequestFilesLeavingEffect,
  updatePullRequestEffect,
} from "./pullRequests";
import { isServerError, serverFailure } from "./serverError";
import { onReturn } from "./sourceControl";

const refOf = (reference: IPullRequestReference) => ({
  projectId: ProjectId.make(reference.ProjectId),
  host: reference.Host,
  repository: reference.Repository,
  number: reference.Number,
});

const allowed = Effect.provideService(RpcPermissionGuard, { authorize: () => Effect.void });

const lastWrite = new Map<string, Promise<unknown>>();

/**
 * Sends a change once the ones before it are answered, so a host applies them in order. An answer
 * this client can't read is a failure like any other: thrown as a bug, it would leave the button
 * that sent the change waiting for good.
 */
function write<A, E>(...args: Parameters<typeof inEnvironment<A, E>>): Promise<A> {
  const [environmentId] = args;
  const send = () =>
    inEnvironment(...args).catch((error: unknown) => {
      throw isServerError(error) ? error : serverFailure(errorText(error), { cause: error });
    });
  const sent = (lastWrite.get(environmentId) ?? Promise.resolve()).then(send, send);
  lastWrite.set(environmentId, sent);
  return sent;
}

const DIFF_TIMEOUT_MS = 60_000;

/** An HTTP request fails at once without a connection, where a socket's waits for one. */
const untilPrepared = Effect.flatMap(EnvironmentSupervisor.EnvironmentSupervisor, (supervisor) =>
  SubscriptionRef.changes(supervisor.prepared).pipe(
    Stream.filter(Option.isSome),
    Stream.runHead,
    Effect.timeoutOption("30 seconds"),
  ),
);

const tickFiles = ({
  EnvironmentId,
  Reference,
  Input,
}: Pick<
  Parameters<typeof tickPullRequestFilesEffect>[0],
  "EnvironmentId" | "Reference" | "Input"
>) =>
  write(
    EnvironmentId,
    requestGuarded(WS_METHODS.pullRequestsSetFilesViewed, {
      ...Input,
      ...refOf(Reference),
    }).pipe(allowed),
  );

const isOperationError = Schema.is(PullRequestOperationError);

const isNotFound = (error: unknown) =>
  isServerError(error) && isOperationError(error.cause) && error.cause.reason === "not-found";

export const pullRequestImplementations = [
  implementation(pullRequestSummaryEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsSummary, refOf(input.Reference)),
    ),
  ),
  implementation(pullRequestDetailEffect, async (input) => {
    try {
      return await onceConnected(
        input.EnvironmentId,
        request(WS_METHODS.pullRequestsDetail, { ...refOf(input.Reference), allowStale: false }),
      );
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }),
  implementation(pullRequestChecksEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsChecks, refOf(input.Reference)),
    ),
  ),
  implementation(pullRequestActivityEffect, (input) =>
    onceConnected(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsActivity, refOf(input.Reference)),
    ),
  ),
  implementation(pullRequestArtifactsEffect, (input) =>
    onceConnected(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsArtifacts, {
        ...refOf(input.Reference),
        page: input.Page,
        ...(input.Head === undefined ? {} : { headSha: input.Head }),
        ...(input.Html === undefined ? {} : { html: input.Html }),
      }),
    ),
  ),
  implementation(pullRequestDiffEffect, (input) =>
    onceConnected(
      input.EnvironmentId,
      Effect.andThen(
        untilPrepared,
        executeConnectedEnvironmentHttpRequest({
          group: "pullRequests",
          method: "POST",
          url: (urls) => urls.diff(),
          timeoutMs: DIFF_TIMEOUT_MS,
          request: ({ client, headers }) =>
            client.diff({
              headers,
              payload: {
                ...refOf(input.Reference),
                ...(input.Commit === undefined ? {} : { commit: input.Commit }),
                ...(input.Cursor === undefined ? {} : { cursor: input.Cursor }),
                ...(input.Path === undefined ? {} : { path: input.Path }),
              },
            }),
        }).pipe(Effect.provide(layerHttpClient)),
      ),
    ),
  ),
  implementation(pullRequestFileContentsEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsDiffFileContents, {
        ...input.Input,
        ...refOf(input.Reference),
      }),
    ),
  ),
  implementation(pullRequestFilesViewedEffect, (input) =>
    onceConnected(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsFilesViewed, refOf(input.Reference)),
    ),
  ),
  implementation(pullRequestThreadCommentsEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsThreadComments, {
        ...input.Input,
        ...refOf(input.Reference),
      }),
    ),
  ),
  implementation(tickPullRequestFilesEffect, async (input) => {
    await tickFiles(input);
  }),
  implementation(tickPullRequestFilesLeavingEffect, (input) => {
    tickFiles(input).catch(() => {});
  }),
  implementation(replyOnPullRequestEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsReplyToThread, {
        ...input.Input,
        ...refOf(input.Reference),
      }).pipe(allowed),
    );
  }),
  implementation(pullRequestStackEffect, (input) =>
    onceConnected(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsStack, refOf(input.Reference)),
    ),
  ),
  implementation(pullRequestBreakdownEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsChangeBreakdown, refOf(input.Reference)),
    ),
  ),
  implementation(actOnPullRequestEffect, async (input) => {
    const reply = await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsRunAction, {
        ...input.Input,
        ...refOf(input.Reference),
        replyWithSummary: true,
      }).pipe(allowed),
    );
    return reply ?? undefined;
  }),
  implementation(updatePullRequestEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsUpdate, {
        ...input.Input,
        ...refOf(input.Reference),
      }).pipe(allowed),
    );
  }),
  implementation(reviewPullRequestEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsSubmitReview, {
        ...input.Input,
        ...refOf(input.Reference),
      }).pipe(allowed),
    );
  }),
  implementation(commentOnPullRequestEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsComment, {
        ...refOf(input.Reference),
        body: input.Body,
      }).pipe(allowed),
    );
  }),
  implementation(editPullRequestCommentEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsUpdateComment, {
        ...input.Input,
        ...refOf(input.Reference),
      }).pipe(allowed),
    );
  }),
  implementation(resolvePullRequestThreadEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsSetThreadResolution, {
        ...input.Input,
        ...refOf(input.Reference),
      }).pipe(allowed),
    );
  }),
  implementation(reactOnPullRequestEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsSetReaction, {
        ...input.Input,
        ...refOf(input.Reference),
      }).pipe(allowed),
    );
  }),
  implementation(requestPullRequestReviewersEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsRequestReviewers, {
        ...input.Input,
        ...refOf(input.Reference),
      }).pipe(allowed),
    );
  }),
  implementation(labelPullRequestEffect, async (input) => {
    await write(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.pullRequestsSetLabels, {
        ...input.Input,
        ...refOf(input.Reference),
      }).pipe(allowed),
    );
  }),
  implementation(pullRequestReviewersEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsReviewerCandidates, {
        ...refOf(input.Reference),
        ...(input.Query === null ? {} : { query: input.Query }),
      }),
    ),
  ),
  implementation(pullRequestLabelsEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsLabelCandidates, refOf(input.Reference)),
    ),
  ),
  implementation(pullRequestMentionsEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsFilterOptions, {
        projectId: ProjectId.make(input.ProjectId),
        ...(input.Sigil === "@" ? { kind: "authors" } : { kind: "references", sigil: input.Sigil }),
        ...(input.Query === null ? {} : { query: input.Query }),
      }),
    ),
  ),
  implementation(forgetPullRequestEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.pullRequestsInvalidate, { reference: refOf(input.Reference) }),
    ),
  ),
];

// Follows apps/web/src/hooks/useLiveRefresh.ts and pullRequestChecksRefreshIntervalMs in
// packages/client-runtime/src/pullRequestChecks.ts.
const CHECKS_EVERY_MS = 45_000;
const ALL_EVERY_MS = 5 * 60_000;
const IDLE_AFTER_MS = 6 * 60_000;
const RETURN_EVERY_MS = 10_000;
const INTERACTIONS = ["pointerdown", "pointermove", "keydown", "wheel"] as const;

export const pullRequestChanges: ResourceImplementation<"pullRequestChanges"> = (params, r) => {
  const reference = params.Reference && refOf(params.Reference);
  let interactedAt = Date.now();
  let readAllAt = interactedAt;
  const readAll = () => {
    readAllAt = Date.now();
    void r.emit({ Read: "all" });
  };
  const interacted = () => {
    interactedAt = Date.now();
  };
  const timer = setInterval(() => {
    const now = Date.now();
    if (document.visibilityState !== "visible" || now - interactedAt >= IDLE_AFTER_MS) return;
    if (now - readAllAt >= ALL_EVERY_MS) readAll();
    else void r.emit({ Read: "checks" });
  }, CHECKS_EVERY_MS);
  const stopReturns = onReturn(() => {
    interacted();
    if (Date.now() - readAllAt >= RETURN_EVERY_MS) readAll();
  });
  for (const event of INTERACTIONS)
    document.addEventListener(event, interacted, { passive: true, signal: r.signal });
  r.signal.addEventListener("abort", () => {
    clearInterval(timer);
    stopReturns();
  });
  let log = EMPTY_PULL_REQUEST_REFRESH_LOG;
  return followLive(
    r,
    params.EnvironmentId,
    subscribe(WS_METHODS.pullRequestsSubscribeRefreshes, { scoped: true }),
    (signal) =>
      Effect.sync(() => {
        const next = appendPullRequestRefreshLog(log, signal);
        if (next === log) return;
        log = next;
        const event = next.events.at(-1);
        if (event === undefined) return;
        if (reference === null || pullRequestRefreshMatchesRef(event, reference)) readAll();
      }),
  );
};
