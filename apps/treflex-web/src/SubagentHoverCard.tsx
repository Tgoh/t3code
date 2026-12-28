import { subagentCardPreview } from "@t3tools/client-runtime/state/subagent-display";
import { Dynamic, type JSX } from "@solidjs/web";
import { type Component, createMemo, For, Show } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { hasProviderIcon, ProviderIcon } from "./brand";
import Environment from "./Environment";
import { Bot, Check, CircleDashed, CircleX, Folder, GitBranch, Terminal, Zap } from "./icons";
import type { IWireModelSelection } from "./Infrastructure/commandEffects";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { type ISubagentCardInput, subagentCard } from "./subagentCard";
import { MiddleTruncate } from "./ui/MiddleTruncate";

export interface ISubagentHoverCard {
  title: string;
  /** The task runs on a linked environment, whose providers this client doesn't have. */
  remote: boolean;
  driver: string | undefined;
  instanceId: string;
  model: string | null;
  selection: IWireModelSelection | undefined;
  status: string;
  elapsed: () => JSX.Element;
  result: string | null | undefined;
  progress: string | null | undefined;
  parent: ISubagentCardInput["parent"];
  child: IWireThreadShell | undefined;
}

const LINE = "flex min-w-0 items-center gap-2";
const WORKING = new Set(["running", "in_progress", "pending", "waiting"]);
const FAILED = new Set(["failed", "error"]);

function statusLook(status: string): { Icon: Component<{ class?: string }>; Tone: string } {
  if (WORKING.has(status)) return { Icon: CircleDashed, Tone: "text-info" };
  if (FAILED.has(status)) return { Icon: CircleX, Tone: "text-error" };
  if (status === "completed") return { Icon: Check, Tone: "text-success" };
  return { Icon: CircleDashed, Tone: "text-muted-foreground" };
}

// Follows SubagentTooltipContent in apps/web/src/components/chat/SubagentTooltipContent.tsx.
export function SubagentHoverCard(props: ISubagentHoverCard) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const card = createMemo(() =>
    subagentCard({
      providers: props.remote ? [] : (environmentState().Replica.Config?.providers ?? []),
      instanceId: props.instanceId,
      model: props.model,
      selection: props.selection,
      parent: props.parent,
      child: props.child,
      projects: environmentState().Replica.Shell.Projects,
    }),
  );
  const badge = () =>
    props.remote ? undefined : environmentState().Replica.InstanceBadges[props.instanceId];
  const driver = () => card().Driver ?? props.driver;
  const look = () => statusLook(props.status);
  const preview = createMemo(() =>
    subagentCardPreview({
      status: props.status as never,
      result: props.result,
      progress: props.progress,
    }),
  );
  return (
    <div class="flex min-w-0 flex-col gap-2 px-1 py-2">
      <div class="truncate leading-tight font-medium" dir="auto">
        {props.title}
      </div>
      <div class="grid gap-1.5 pl-0.5 text-muted-foreground">
        <div class={`${LINE} [&_.provider-icon]:opacity-60`}>
          <Show when={hasProviderIcon(driver())} fallback={<Bot class="size-3 shrink-0" />}>
            <ProviderIcon driver={driver()} size={12} badge={badge()} dot />
          </Show>
          <span class="inline-flex min-w-0 items-center gap-1 text-foreground/75">
            <span class="min-w-0 truncate">
              {badge() ? `${card().Model} · ${badge()!.Name}` : card().Model}
            </span>
            <Show when={card().Effort !== null || card().Speed !== null}>
              <span class="inline-flex shrink-0 items-center gap-1">
                {card().Effort === null ? null : " · "}
                <Show when={card().Speed}>
                  {(speed) => (
                    <>
                      <Zap aria-hidden="true" class="size-3 fill-current opacity-80" />
                      <span class="sr-only">
                        {speed() === "ultrafast" ? "Ultrafast mode on" : "Fast mode on"}
                      </span>
                    </>
                  )}
                </Show>
                {card().Effort}
              </span>
            </Show>
          </span>
        </div>
        <div class="flex min-w-0 items-center justify-between gap-4">
          <span
            class={`inline-flex items-center gap-1 rounded-sm font-medium capitalize ${look().Tone}`}
          >
            <Dynamic component={look().Icon} class="size-3 shrink-0" />
            {props.status.replaceAll("_", " ")}
          </span>
          <span class="tabular-nums">{props.elapsed()}</span>
        </div>
        <For each={card().Workspace}>
          {(held) => (
            <div class={LINE}>
              <Dynamic component={held.Branch ? GitBranch : Folder} class="size-3 shrink-0" />
              <span class="sr-only">{held.Label}</span>
              <MiddleTruncate value={held.Value} showTitle={false} />
            </div>
          )}
        </For>
        <Show when={preview()}>
          {(text) => (
            <div class={LINE}>
              <Terminal class="size-3 shrink-0" />
              <MiddleTruncate value={text()} showTitle={false} />
            </div>
          )}
        </Show>
      </div>
    </div>
  );
}
