import { Dynamic } from "@solidjs/web";
import { type Component, Show } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { hasProviderIcon, ProviderIcon } from "./brand";
import Environment from "./Environment";

const DOTS: Record<string, string> = {
  running: "bg-info",
  in_progress: "bg-info",
  pending: "bg-info",
  waiting: "bg-info",
  failed: "bg-destructive",
  error: "bg-destructive",
  completed: "bg-success",
};

// Follows ThreadRelationshipIcon in apps/web/src/components/chat/ThreadRelationshipIcon.tsx.
export function LineageIcon(props: {
  fallback: Component<{ class?: string }>;
  driver?: string | undefined;
  instanceId?: string | undefined;
  status: string | null;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const badges = () => environmentState().Replica.InstanceBadges;
  return (
    <span
      aria-hidden="true"
      class="relative inline-flex h-4 min-w-4 flex-none items-center justify-center text-muted-foreground"
    >
      <Show
        when={hasProviderIcon(props.driver)}
        fallback={<Dynamic component={props.fallback} class="size-4 flex-none" />}
      >
        <ProviderIcon driver={props.driver} badge={badges()[props.instanceId ?? ""]} />
      </Show>
      <span
        class={`absolute left-3 size-2 rounded-full border-2 border-card data-badged:-top-1 not-data-badged:-bottom-1 ${DOTS[props.status ?? ""] ?? "bg-muted-foreground/45"}`}
        data-badged={Object.keys(badges()).length > 0 ? "" : undefined}
      />
    </span>
  );
}
