import {
  hideHostPressure,
  type HostPressureHide,
  shownHostPressureKinds,
  type ShownHostPressure,
} from "@t3tools/client-runtime/host-pressure-dismissals";
import {
  EnvironmentId,
  type HostPressure,
  type HostPressureAgent,
  hostPressureCulprit,
  hostPressureRanking,
  ThreadId,
} from "@t3tools/contracts";
import { action, handOff, type OpenGenerator, type SelectorGenerator } from "treflex";

import type { IEnvironment } from "./Environment";
import { minute } from "./Infrastructure/clock";
import { clockNowEffect } from "./Infrastructure/preferences";
import { formatBytes } from "./MachineLoad";
import { setPreferences } from "./Preferences";
import { stopAgent } from "./threadNow";

// Follows apps/web/src/components/sidebar/SidebarHostPressureWarning.tsx.
/** What the server's machine is short of, less what was dismissed on this device, or null. */
export function* pressureWarning(
  draft: IEnvironment,
): SelectorGenerator<(ShownHostPressure & { readonly pressure: HostPressure }) | null> {
  const pressure = draft.Replica.Config?.hostPressure as HostPressure | undefined;
  if (pressure === undefined) return null;
  const environmentId = EnvironmentId.make(draft.EnvironmentId);
  const kinds = shownHostPressureKinds(
    draft.Local.Preferences.PressureDismissals,
    { environmentId, pressure },
    yield* minute(draft),
  );
  return kinds.length === 0 ? null : { environmentId, pressure, kinds };
}

/** `shown` is what the notice displayed, so nothing that arrived since is hidden unseen. */
export const dismissPressure = action(function* dismissPressure(
  draft: IEnvironment,
  shown: ShownHostPressure,
  hide: HostPressureHide,
): OpenGenerator {
  const now = yield* clockNowEffect();
  const held = draft.Local.Preferences.PressureDismissals;
  yield* handOff(
    setPreferences(draft, {
      PressureDismissals: [...hideHostPressure(held, [shown], hide, now)],
    }),
  );
});

/** Memory or cores, whichever the server ranked agents by. */
export function agentUsage(agent: HostPressureAgent, rankedBy: "memory" | "cpu"): string {
  if (rankedBy === "memory" || agent.cpuCores === null) return formatBytes(agent.memoryBytes);
  return `${agent.cpuCores} ${agent.cpuCores === 1 ? "core" : "cores"}`;
}

// Follows useThreadHostPressureNote in apps/web/src/components/sidebar/SidebarThreadHostPressure.tsx.
/** Why a thread is marked, when its agent is among the heaviest on a strained machine. */
export function pressureNote(pressure: HostPressure | undefined, threadId: string): string | null {
  const agent = hostPressureCulprit(pressure, ThreadId.make(threadId));
  if (pressure === undefined || agent === null) return null;
  const rankedBy = hostPressureRanking(pressure);
  const trouble = rankedBy === "memory" ? "low on memory" : "overloaded";
  return `Using ${agentUsage(agent, rankedBy)} while this machine is ${trouble}. Stopping it helps the rest.`;
}

export const forceStopThread = action(
  function* forceStopThread(draft: IEnvironment, threadId: string): OpenGenerator {
    yield* stopAgent({ EnvironmentId: draft.EnvironmentId, ThreadId: threadId, RunId: null });
  },
  { whileRunning: "ignore" },
);
