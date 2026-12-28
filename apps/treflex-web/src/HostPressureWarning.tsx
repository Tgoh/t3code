// Follows apps/web/src/components/sidebar/SidebarHostPressureWarning.tsx, for the one machine this
// client connects to.
import {
  canHideHostPressureUntilClear,
  type HostPressureHide,
  hostPressureExplanation,
  hostPressureTitle,
} from "@t3tools/client-runtime/host-pressure-dismissals";
import { type HostPressure, type HostPressureAgent, hostPressureRanking } from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { mSource } from "gt-i18n";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useSelect } from "treflex-solid";

import Environment, { selectThread } from "./Environment";
import { agentUsage, dismissPressure, forceStopThread, pressureWarning } from "./hostPressure";
import { CalendarClock, CircleCheck, Clock, TriangleAlert } from "./icons";
import { formatBytes } from "./MachineLoad";
import { useRowConnection } from "./ThreadCard";
import { Button, InlineButton } from "./ui/Button";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";
import { SidebarMenuButton, SidebarMenuItem } from "./ui/Sidebar";
import { useSidebarSheet } from "./viewport";

function AgentRow(props: {
  agent: HostPressureAgent;
  rankedBy: "memory" | "cpu";
  onOpened: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const stopping = useInFlight(forceStopThread, () => environmentState());
  const [asked, setAsked] = createSignal(false);
  const name = () => {
    const { agent, threadId } = props.agent;
    if (threadId === null) return `${agent} (shared)`;
    return environmentState().Replica.Shell.Threads[threadId]?.title ?? agent;
  };
  const canStop = () =>
    environmentState().Replica.Config?.environment.capabilities.threadForceStop === true;
  return (
    <li class="flex min-w-0 items-center gap-2 text-xs">
      <Show
        when={props.agent.threadId}
        fallback={
          <span dir="auto" class="min-w-0 flex-1 truncate">
            {name()}
          </span>
        }
      >
        {(threadId) => (
          <span class="min-w-0 flex-1 truncate *:max-w-full">
            <InlineButton
              onClick={() => {
                void dispatch(selectThread, environment, threadId());
                props.onOpened();
              }}
            >
              <span dir={textDirection(name())} class="truncate">
                {name()}
              </span>
            </InlineButton>
          </span>
        )}
      </Show>
      <span class="shrink-0 text-muted-foreground tabular-nums">
        {agentUsage(props.agent, props.rankedBy)}
      </span>
      <Show when={canStop() ? props.agent.threadId : null}>
        {(threadId) => (
          <InlineButton
            tone="muted"
            disabled={stopping()}
            onClick={() => {
              setAsked(true);
              void dispatch(forceStopThread, environment, threadId()).finally(() =>
                setAsked(false),
              );
            }}
          >
            {asked() && stopping() ? "Force stopping..." : "Force stop"}
          </InlineButton>
        )}
      </Show>
    </li>
  );
}

function PressureDetails(props: { pressure: HostPressure; onOpened: () => void }) {
  return (
    <Show when={props.pressure.heaviestAgents.length > 0}>
      <ul class="m-0 mt-2 flex list-none flex-col gap-1 p-0">
        <For each={props.pressure.heaviestAgents}>
          {(agent) => (
            <AgentRow
              agent={agent}
              rankedBy={hostPressureRanking(props.pressure)}
              onOpened={props.onOpened}
            />
          )}
        </For>
      </ul>
    </Show>
  );
}

const HIDES = [
  { Hide: "untilClear", Icon: CircleCheck, Label: "Until it clears" },
  { Hide: "hour", Icon: Clock, Label: "For 1 hour" },
  { Hide: "tomorrow", Icon: CalendarClock, Label: "Until tomorrow" },
] as const satisfies readonly { Hide: HostPressureHide; Icon: unknown; Label: string }[];

export function HostPressureWarning(props: { class: string }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const sidebar = useSidebarSheet();
  const environmentPressureWarning = useSelect(pressureWarning, environment);
  const connection = useRowConnection();
  const dismissLabelId = createUniqueId();
  // A disconnected machine's last sample is stale, not a current warning.
  const warning = () => (connection() === "connected" ? environmentPressureWarning() : null);
  const machine = () => environmentState().Label || null;
  return (
    <Show when={warning()}>
      {(shown) => {
        const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
        const title = () => mSource(hostPressureTitle(shown().kinds[0]!, machine()));
        return (
          <SidebarMenuItem class={props.class}>
            <SidebarMenuButton
              size="icon"
              aria-label={title()}
              aria-haspopup="dialog"
              aria-expanded="false"
              data-tip={title()}
              onClick={(event) => {
                const button = event.currentTarget;
                setAnchor((held) => (held === null ? button : null));
              }}
            >
              <span class="inline-flex text-warning-foreground">
                <TriangleAlert class="size-4" />
              </span>
            </SidebarMenuButton>
            <Presence when={anchor()}>
              {(held) => (
                <PopoverPopup
                  anchor={held()}
                  side="top"
                  align="end"
                  padding="compact"
                  width="md"
                  label={title()}
                  onClose={() => setAnchor(null)}
                >
                  <For each={[...shown().kinds]}>
                    {(kind, index) => (
                      <div class={index() === 0 ? undefined : "mt-3"}>
                        <h2 class="text-sm font-semibold wrap-anywhere">
                          {mSource(hostPressureTitle(kind, machine()))}
                        </h2>
                        <p class="mt-1 max-w-64 text-2xs text-muted-foreground">
                          {mSource(hostPressureExplanation(kind, shown().pressure, formatBytes))}
                        </p>
                      </div>
                    )}
                  </For>
                  <PressureDetails
                    pressure={shown().pressure}
                    onOpened={() => {
                      setAnchor(null);
                      sidebar.setOpen(false);
                    }}
                  />
                  <div
                    role="group"
                    aria-labelledby={dismissLabelId}
                    class="mt-3 border-t border-border/60 pt-2"
                  >
                    <p id={dismissLabelId} class="text-xs text-muted-foreground">
                      Dismiss notice
                    </p>
                    <div class="-mx-2 mt-1 flex flex-col">
                      <For
                        each={HIDES.filter(
                          ({ Hide }) =>
                            Hide !== "untilClear" || canHideHostPressureUntilClear([shown()]),
                        )}
                      >
                        {({ Hide, Icon, Label }) => (
                          <Button
                            variant="ghost"
                            size="compact"
                            onClick={() => {
                              setAnchor(null);
                              void dispatch(dismissPressure, environment, shown(), Hide);
                            }}
                          >
                            <Icon />
                            <span class="mr-auto">{Label}</span>
                          </Button>
                        )}
                      </For>
                    </div>
                  </div>
                </PopoverPopup>
              )}
            </Presence>
          </SidebarMenuItem>
        );
      }}
    </Show>
  );
}
