import {
  type RuntimeSubagent,
  workflowMemberCachedLabel,
} from "@t3tools/client-runtime/state/subagentRuntime";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts";
import { deriveSubagentElapsedMs } from "@t3tools/shared/orchestrationTiming";
import { type Accessor, createEffect, createSignal, Show } from "solid-js";

import { compactElapsed, fullElapsed, type ILineageAgent } from "./lineage";

export const SECOND = 1_000;

export function useTick(live: Accessor<boolean>): Accessor<number> {
  const [now, setNow] = createSignal(Date.now());
  createEffect(live, (isLive) => {
    if (!isLive) return;
    const tick = setInterval(() => setNow(Date.now()), SECOND);
    return () => clearInterval(tick);
  });
  return now;
}

/** A workflow agent's run time, or what stands for it when the workflow reused an earlier answer. */
export function MemberElapsed(props: { member: RuntimeSubagent; full?: boolean }) {
  return (
    <Show
      when={!props.member.cached}
      fallback={<span class="flex-none">{workflowMemberCachedLabel()}</span>}
    >
      <AgentElapsed
        agent={{
          Status: props.member.status,
          StartedAt: props.member.startedAt,
          CompletedAt: props.member.completedAt,
        }}
        full={props.full === true}
      />
    </Show>
  );
}

/** A subagent task's run time, ticking each second while it runs. */
export function AgentElapsed(props: { agent: ILineageAgent; full?: boolean }) {
  const now = useTick(() => isOrchestrationV2WorkActive(props.agent.Status as never));
  const elapsed = () =>
    deriveSubagentElapsedMs(
      {
        status: props.agent.Status as never,
        startedAt: props.agent.StartedAt,
        completedAt: props.agent.CompletedAt,
      },
      now(),
    );
  return (
    <Show when={elapsed() !== null}>
      {(props.full === true ? fullElapsed : compactElapsed)(elapsed() ?? 0)}
    </Show>
  );
}
