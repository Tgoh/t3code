import {
  formatModelSelectionEffort,
  formatProviderSubagentStatus,
} from "@t3tools/client-runtime/state/thread-execution";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts";
import { createMemo, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { useTick } from "./AgentElapsed";
import { ProviderIcon } from "./brand";
import { visibleThreadId } from "./checkout";
import { COMPOSER_SURFACE } from "./Composer";
import Environment, { selectThread } from "./Environment";
import { ArrowUpLeft } from "./icons";
import OpenThread from "./OpenThread";
import { providerSubagentStatus, reportedModel } from "./subagents";
import ThreadSession, {
  effectiveModel,
  effectiveModelDriver,
  effectiveModelName,
} from "./ThreadSession";
import { Button } from "./ui/Button";

// Follows ProviderSubagentBar and ReadOnlyComposerBar in apps/web/src/components/chat.
/** Stands where the message box would on a subagent that takes no messages. */
export function ProviderSubagentBar() {
  const threadState = useEntity(useProvider(OpenThread));
  const session = useProvider(ThreadSession);
  const driver = useSelect(effectiveModelDriver, session);
  const model = useSelect(effectiveModel, session);
  const modelName = useSelect(effectiveModelName, session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const mainThreadId = useSelect(visibleThreadId, environment);
  const dispatch = useDispatch();
  const parentId = () => {
    const parent = threadState().Thread?.lineage.parentThreadId ?? null;
    return parent === mainThreadId() ? null : parent;
  };
  const effort = createMemo(() => {
    const selection = threadState().Thread?.modelSelection;
    if (selection === undefined) return null;
    const provider = environmentState().Replica.Config?.providers.find(
      (held) => held.instanceId === selection.instanceId,
    );
    return formatModelSelectionEffort(
      selection as never,
      (provider?.models ?? []) as never,
      reportedModel(threadState()) as never,
    );
  });
  const status = createMemo(() => providerSubagentStatus(threadState()));
  const now = useTick(() => {
    const held = status();
    return held !== null && isOrchestrationV2WorkActive(held.status);
  });
  const announced = () => {
    const held = status();
    const name = [modelName() ?? "", effort()].filter(Boolean).join(", ");
    const said = formatProviderSubagentStatus(
      held === null ? null : { ...held, startedAt: null },
      0,
    );
    return `${name} subagent: ${said}`.trim();
  };
  return (
    <div class={`${COMPOSER_SURFACE} @container/composer-surface`}>
      <div class="flex min-h-12 items-center gap-3 rounded-2xl py-2 ps-5 pe-2 text-sm">
        <div class="flex min-w-0 flex-1 items-center gap-3 @max-[560px]/composer-surface:flex-col @max-[560px]/composer-surface:items-start @max-[560px]/composer-surface:gap-0.5">
          <span class="flex min-w-0 max-w-full items-center gap-2">
            <ProviderIcon
              driver={driver()}
              size={16}
              badge={environmentState().Replica.InstanceBadges[model()?.instanceId ?? ""]}
            />
            <span class="min-w-0 truncate font-medium text-foreground">
              {modelName() ?? "Subagent"}
            </span>
            <Show when={effort()}>
              {(held) => <span class="shrink-0 text-muted-foreground">{held()}</span>}
            </Show>
          </span>
          <span
            class="min-w-0 max-w-full truncate text-muted-foreground tabular-nums @max-[560px]/composer-surface:text-xs"
            aria-hidden="true"
          >
            {formatProviderSubagentStatus(status(), now())}
          </span>
        </div>
        <span role="status" class="sr-only">
          {announced()}
        </span>
        <span class="shrink-0 text-muted-foreground @max-[640px]/composer-surface:sr-only">
          Runs on its own
        </span>
        <Show when={parentId()}>
          {(parent) => (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => dispatch(selectThread, environment, parent())}
            >
              <ArrowUpLeft />
              <span class="@max-[320px]/composer-surface:sr-only">Open parent</span>
            </Button>
          )}
        </Show>
      </div>
    </div>
  );
}
