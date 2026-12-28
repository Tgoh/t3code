import { EnvironmentRegistry } from "@t3tools/client-runtime/connection";
import { sessionStateRetryDelayMs } from "@t3tools/client-runtime/state/session";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { ResourceImplementation } from "treflex";

import { connectionRuntime } from "./connection";
import type { IEnvironmentSession } from "./environmentInfo";

declare module "treflex" {
  interface ResourceTypeRegistry {
    /** What this client's session may do, read again on each connection and as the page comes back. */
    sessionGrant: {
      params: { EnvironmentId: string };
      message: { Session: IEnvironmentSession };
    };
  }
}

// Follows the `staleTime` of `sessionStateAtom` in packages/client-runtime/src/state/session.ts.
const STALE_MS = 30_000;

export async function readSession() {
  const response = await fetch("/api/auth/session");
  if (!response.ok) throw new Error(`Session check failed with HTTP ${response.status}.`);
  const session = await response.json();
  const Session: IEnvironmentSession = {
    authenticated: session.authenticated === true,
    sessionId: session.sessionId,
    scopes: session.scopes,
    permissions: session.permissions,
    auth: { serverUpdateScope: session.auth?.serverUpdateScope },
  };
  const BootstrapMethods: string[] = Array.isArray(session.auth?.bootstrapMethods)
    ? session.auth.bootstrapMethods
    : [];
  return { Session, BootstrapMethods };
}

export const sessionGrant: ResourceImplementation<"sessionGrant"> = async (params, r) => {
  let connected = false;
  let failures = 0;
  let asked = 0;
  let readAt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    clearTimeout(retry);
    asked += 1;
    const mine = asked;
    const answer = await readSession().catch(() => null);
    if (r.signal.aborted || mine !== asked) return;
    if (answer !== null) {
      failures = 0;
      readAt = Date.now();
      await r.emit({ Session: answer.Session });
    } else if (connected) {
      retry = setTimeout(() => void read(), sessionStateRetryDelayMs(failures));
      failures += 1;
    }
  };
  const onVisible = () => {
    if (document.visibilityState === "visible" && connected && Date.now() - readAt >= STALE_MS)
      void read();
  };
  document.addEventListener("visibilitychange", onVisible);
  r.signal.addEventListener("abort", () => {
    clearTimeout(retry);
    document.removeEventListener("visibilitychange", onVisible);
  });
  const program = Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    yield* registry.stateChanges(EnvironmentId.make(params.EnvironmentId)).pipe(
      Stream.runForEach(({ phase }) =>
        Effect.sync(() => {
          const before = connected;
          connected = phase === "connected";
          if (!connected) clearTimeout(retry);
          else if (!before) {
            failures = 0;
            void read();
          }
        }),
      ),
    );
  });
  await connectionRuntime.runPromiseExit(program, { signal: r.signal });
};
