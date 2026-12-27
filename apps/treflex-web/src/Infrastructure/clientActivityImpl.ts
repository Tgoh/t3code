import { EnvironmentRegistry, EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { request } from "@t3tools/client-runtime/rpc";
import { EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { implementation, type ResourceImplementation } from "treflex";

import { reportActivityEffect } from "./clientActivity";
import { inEnvironment } from "./commandsImpl";
import { connectionRuntime } from "./connection";
import { randomId } from "./randomId";
import { isServerError } from "./serverError";

// Follows apps/web/src/lib/backgroundActivityReporter.ts.
const CLIENT_ID_STORAGE_KEY = "t3.backgroundActivity.clientId";
const REPORT_TIMEOUT_MS = 15_000;
// The server's MAX_LEASE_TTL_MS caps it.
const LEASE_TTL_MS = 120_000;
const RECENT_INTERACTION_WINDOW_MS = LEASE_TTL_MS;

function clientId(): string {
  try {
    const existing = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing) return existing;
    const next = randomId();
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return "ephemeral-browser-client";
  }
}

export const reportActivityImpl = implementation(reportActivityEffect, async (input) => {
  const report = Effect.gen(function* () {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    const connection = yield* SubscriptionRef.get(supervisor.state);
    if (connection.phase !== "connected") return "offline" as const;
    const observedAt = yield* DateTime.now;
    yield* request(WS_METHODS.serverReportClientActivity, {
      environmentId: EnvironmentId.make(input.EnvironmentId),
      clientId: clientId(),
      clientKind: "web",
      visible: input.Visible,
      focused: input.Focused,
      recentlyInteracted: input.RecentlyInteracted,
      appState: input.Visible ? "active" : "background",
      scopes: input.Scopes,
      ttlMs: LEASE_TTL_MS,
      observedAt,
    });
    return "sent" as const;
  }).pipe(Effect.timeout(`${REPORT_TIMEOUT_MS} millis`));
  return inEnvironment(input.EnvironmentId, report).catch((error: unknown) => {
    if (isServerError(error)) return "failed" as const;
    throw error;
  });
});

export const environmentConnected: ResourceImplementation<"environmentConnected"> = (params, r) => {
  let generation: number | null = null;
  const program = Effect.gen(function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    yield* registry.stateChanges(EnvironmentId.make(params.EnvironmentId)).pipe(
      Stream.runForEach((state) =>
        Effect.promise(async () => {
          if (state.phase !== "connected") {
            generation = null;
            return;
          }
          if (state.generation === generation) return;
          generation = state.generation;
          await r.emit({});
        }),
      ),
    );
  });
  return connectionRuntime.runPromise(program, { signal: r.signal });
};

/** Reports visibility, focus and recent interaction, on open and whenever one changes. */
export const deviceActivity: ResourceImplementation<"deviceActivity"> = (_params, r) => {
  let lastInteractionAt = Number.NEGATIVE_INFINITY;
  let recent = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const emit = (online = false) =>
    void r.emit({
      Visible: document.visibilityState === "visible",
      Focused: document.hasFocus(),
      RecentlyInteracted: recent,
      ...(online ? { Online: true } : {}),
    });
  const onOnline = () => emit(true);
  const onChange = () => emit();
  const checkIdle = () => {
    const left = lastInteractionAt + RECENT_INTERACTION_WINDOW_MS - performance.now();
    if (left > 0) {
      idleTimer = setTimeout(checkIdle, left);
      return;
    }
    idleTimer = undefined;
    recent = false;
    emit();
  };
  const onInteraction = () => {
    lastInteractionAt = performance.now();
    if (recent) return;
    recent = true;
    idleTimer = setTimeout(checkIdle, RECENT_INTERACTION_WINDOW_MS);
    emit();
  };
  const passive = { passive: true } as const;
  document.addEventListener("visibilitychange", onChange);
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);
  window.addEventListener("online", onOnline);
  window.addEventListener("pointermove", onInteraction, passive);
  window.addEventListener("keydown", onInteraction);
  window.addEventListener("wheel", onInteraction, passive);
  window.addEventListener("touchstart", onInteraction, passive);
  r.signal.addEventListener("abort", () => {
    clearTimeout(idleTimer);
    document.removeEventListener("visibilitychange", onChange);
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("pointermove", onInteraction);
    window.removeEventListener("keydown", onInteraction);
    window.removeEventListener("wheel", onInteraction);
    window.removeEventListener("touchstart", onInteraction);
  });
  emit();
};
