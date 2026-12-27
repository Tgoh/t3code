import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  request,
  requestGuarded,
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each command
  RpcPermissionGuard,
  subscribe,
} from "@t3tools/client-runtime/rpc";
import {
  diagnosticsHistorySinceTimestamp,
  mergeIncrementalDiagnosticsBuckets,
} from "@t3tools/client-runtime/state/server";
import { WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { implementation, type ResourceImplementation } from "treflex";

import { errorText } from "../errorText";
import { inEnvironment } from "./commandsImpl";
import {
  checkEndpointEffect,
  type IDiagnosticsRead,
  type IHistoryWindow,
  retryMonitorEffect,
  signalProcessEffect,
} from "./diagnostics";
import { failureText, followLive } from "./followItems";

interface IReadSurface<T> {
  status(detail?: string): void;
  readonly signal: AbortSignal;
  expose(value: IDiagnosticsRead<T>): void;
  methods(handlers: { refresh: () => void }): void;
}

function refreshable(r: Pick<IReadSurface<never>, "methods">): Effect.Effect<void> {
  let due = false;
  let wake = () => {};
  r.methods({
    refresh: () => {
      due = true;
      wake();
    },
  });
  return Effect.callback<void>((resume) => {
    wake = () => {
      if (!due) return;
      due = false;
      resume(Effect.void);
    };
    wake();
    return Effect.sync(() => {
      wake = () => {};
    });
  });
}

/** Reads once connected and on each reconnection or refresh, and `every` so often where it's given. */
export function followRead<T, E>(
  r: IReadSurface<T>,
  environmentId: string,
  read: (
    previous: Option.Option<T>,
  ) => Effect.Effect<T, E, EnvironmentSupervisor.EnvironmentSupervisor>,
  every?: "5 seconds" | "30 seconds",
): Promise<void> {
  const refreshed = refreshable(r);
  const next =
    every === undefined
      ? refreshed
      : refreshed.pipe(Effect.timeoutOrElse({ duration: every, orElse: () => Effect.void }));
  let data: T | null = null;
  let error: string | null = null;
  const show = (pending: boolean) => r.expose({ Data: data, Error: error, Pending: pending });
  const once = Effect.suspend(() => {
    show(true);
    return read(Option.fromNullishOr(data));
  }).pipe(
    Effect.match({
      onFailure: (failure) => {
        error = errorText(failure);
      },
      onSuccess: (answer) => {
        data = answer;
        error = null;
      },
    }),
    Effect.andThen(Effect.sync(() => show(false))),
    Effect.andThen(next),
  );
  show(true);
  const reads = Stream.unwrap(
    Effect.map(EnvironmentSupervisor.EnvironmentSupervisor, (supervisor) =>
      SubscriptionRef.changes(supervisor.session).pipe(
        Stream.switchMap(
          Option.match({
            onNone: () => Stream.empty,
            onSome: () => Stream.fromEffectRepeat(once),
          }),
        ),
      ),
    ),
  );
  return followLive(r, environmentId, reads, () => Effect.void);
}

const REREAD_EVERY = "5 seconds";
const window = (params: IHistoryWindow) => ({
  windowMs: params.WindowMs,
  bucketMs: params.BucketMs,
});

export const resourceTelemetry: ResourceImplementation<"resourceTelemetry"> = (params, r) => {
  const refreshed = refreshable(r);
  r.expose({ Data: null, Error: null, Pending: true });
  return followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.subscribeResourceTelemetry,
      {},
      {
        resubscribe: Stream.fromEffectRepeat(refreshed),
        onExpectedFailure: (cause) =>
          Effect.sync(() => r.expose({ Data: null, Error: failureText(cause), Pending: false })),
      },
    ),
    (snapshot) => Effect.sync(() => r.expose({ Data: snapshot, Error: null, Pending: false })),
  );
};

// This read and processResourceHistory follow the queries of the same names in
// packages/client-runtime/src/state/server.ts, which fetch only the newest buckets after the first.
export const resourceTelemetryHistory: ResourceImplementation<"resourceTelemetryHistory"> = (
  params,
  r,
) => {
  const input = window(params);
  return followRead(
    r,
    params.EnvironmentId,
    (previous) => {
      const sinceTimestamp = diagnosticsHistorySinceTimestamp(previous, {});
      return request(
        WS_METHODS.serverGetResourceTelemetryHistory,
        sinceTimestamp === undefined ? input : { ...input, sinceTimestamp },
      ).pipe(
        Effect.flatMap((incoming) => {
          if (incoming.incremental !== true) return Effect.succeed(incoming);
          const buckets = mergeIncrementalDiagnosticsBuckets(previous, incoming);
          return buckets === null
            ? request(WS_METHODS.serverGetResourceTelemetryHistory, input)
            : Effect.succeed({ ...incoming, buckets, incremental: false });
        }),
      );
    },
    REREAD_EVERY,
  );
};

export const processResourceHistory: ResourceImplementation<"processResourceHistory"> = (
  params,
  r,
) => {
  const input = window(params);
  return followRead(
    r,
    params.EnvironmentId,
    (previous) => {
      const sinceTimestamp = diagnosticsHistorySinceTimestamp(previous, {});
      return request(
        WS_METHODS.serverGetProcessResourceHistory,
        sinceTimestamp === undefined ? input : { ...input, sinceTimestamp },
      ).pipe(
        Effect.flatMap((incoming) => {
          if (incoming.incremental !== true) return Effect.succeed(incoming);
          const buckets = mergeIncrementalDiagnosticsBuckets(previous, incoming);
          return buckets === null
            ? request(WS_METHODS.serverGetProcessResourceHistory, input)
            : Effect.succeed({ ...incoming, buckets, incremental: false });
        }),
      );
    },
    REREAD_EVERY,
  );
};

export const processDiagnostics: ResourceImplementation<"processDiagnostics"> = (params, r) =>
  followRead(r, params.EnvironmentId, () => request(WS_METHODS.serverGetProcessDiagnostics, {}));

export const traceDiagnostics: ResourceImplementation<"traceDiagnostics"> = (params, r) =>
  followRead(r, params.EnvironmentId, () => request(WS_METHODS.serverGetTraceDiagnostics, {}));

const allowAll = { authorize: () => Effect.void };

export const diagnosticsImplementations = [
  implementation(signalProcessEffect, async (input) => {
    const result = await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverSignalProcess, {
        pid: input.Pid,
        startTimeMs: input.StartTimeMs,
        signal: input.Signal,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
    return { Signaled: result.signaled, Message: Option.getOrNull(result.message) };
  }),
  implementation(retryMonitorEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverRetryResourceTelemetry, {}).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(checkEndpointEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.serverCheckOtlpEndpoint, {
        signal: input.Signal,
        url: input.Url,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    ),
  ),
];
