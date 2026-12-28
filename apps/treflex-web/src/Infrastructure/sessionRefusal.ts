import { EnvironmentRegistry } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { connectionRuntime } from "./connection";
import { allowCopies, refuseCopies } from "./deviceCache";

/**
 * Whether the server says this browser is signed out. Anything short of that answer, such as an
 * outage, a proxy's page or a failure inside the server, is false.
 */
async function sessionRefused(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/session");
    if (!response.ok) return false;
    const session = (await response.json()) as { authenticated?: unknown } | null;
    return session?.authenticated === false;
  } catch {
    return false;
  }
}

/**
 * Clears the device's copies once the server refuses this browser's session, and keeps none until
 * a connection is accepted again.
 */
export async function clearCopiesOnRefusal(
  environmentId: string,
  signal: AbortSignal,
): Promise<void> {
  let connected = false;
  let checking = false;
  // A browser hides why a socket was refused, so each failed attempt asks over HTTP.
  const check = async () => {
    if (checking) return;
    checking = true;
    if ((await sessionRefused()) && !connected) await refuseCopies();
    checking = false;
  };
  const program = Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    yield* registry.stateChanges(EnvironmentId.make(environmentId)).pipe(
      Stream.runForEach(({ phase }) =>
        Effect.sync(() => {
          connected = phase === "connected";
          if (connected) allowCopies();
          else if (phase === "backoff" || phase === "blocked") void check();
        }),
      ),
    );
  });
  await connectionRuntime.runPromiseExit(program, { signal });
}
