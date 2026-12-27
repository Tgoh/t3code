import { usageAccessReadsLabel } from "@t3tools/client-runtime/state/usage-access";
import { PROVIDER_DISPLAY_NAMES, type UsageAccessRequest } from "@t3tools/contracts";
import { useInFlight, useDispatch, useEntity, useProvider } from "treflex-solid";
import { createSignal, For } from "solid-js";

import { ProviderIcon } from "./brand";
import Environment from "./Environment";
import { answerUsageAccess } from "./Settings";
import { Button } from "./ui/Button";
import { Switch } from "./ui/Switch";

// Follows SettingsGroup's grouped, divided look in apps/web/src/components/settings/SettingsGroup.tsx.
const GROUP =
  "relative overflow-visible rounded-xl border border-border/60 bg-card/40 text-foreground shadow-xs/5 *:not-first:border-t *:not-first:border-border/50";

export type IUsageAccessAgent = Pick<UsageAccessRequest, "instanceId" | "driver">;

/** Follows UsageAccessQuestion in apps/web/src/components/usage/UsageAccessDialog.tsx. */
export function UsageAccessQuestion(props: {
  requests: readonly IUsageAccessAgent[];
  onAnswered?: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const saving = useInFlight(answerUsageAccess, () => environmentState());
  const [declined, setDeclined] = createSignal<ReadonlySet<string>>(new Set());
  const label = (request: IUsageAccessAgent) =>
    environmentState().Replica.Config?.providers.find(
      (provider) => provider.instanceId === request.instanceId,
    )?.displayName ??
    PROVIDER_DISPLAY_NAMES[request.driver as keyof typeof PROVIDER_DISPLAY_NAMES] ??
    request.instanceId;
  const toggle = (instanceId: string, checked: boolean) =>
    setDeclined((current) => {
      const next = new Set(current);
      if (checked) next.delete(instanceId);
      else next.add(instanceId);
      return next;
    });
  const answer = (allowSelected: boolean) =>
    void dispatch(
      answerUsageAccess,
      environment,
      props.requests.map((request) => ({
        InstanceId: request.instanceId,
        Driver: request.driver,
        Allowed: allowSelected && !declined().has(request.instanceId),
      })),
    ).then(() => props.onAnswered?.());
  const noneSelected = () => props.requests.every((request) => declined().has(request.instanceId));
  return (
    <section
      aria-labelledby="usage-access-title"
      class="mx-auto flex min-h-[min(34rem,70vh)] w-full max-w-sm flex-col justify-center gap-5"
    >
      <div class="flex flex-col gap-1">
        <h2 id="usage-access-title" class="text-xl leading-snug font-semibold">
          Show agent usage?
        </h2>
        <p class="text-sm text-muted-foreground">
          T3 Code reads these from each agent, system-wide. Pick which agents to allow.
        </p>
      </div>
      <div class={GROUP}>
        <For each={props.requests}>
          {(request) => (
            <div class="flex items-center gap-3 px-3.5 py-3">
              <ProviderIcon driver={request.driver} />
              <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-sm font-medium">{label(request)}</span>
                <span class="text-xs text-muted-foreground">
                  {usageAccessReadsLabel(request.driver)}
                </span>
              </div>
              <Switch
                aria-label={label(request)}
                checked={!declined().has(request.instanceId)}
                disabled={saving()}
                onCheckedChange={(checked) => toggle(request.instanceId, checked)}
              />
            </div>
          )}
        </For>
      </div>
      <div class="flex justify-end gap-2">
        <Button variant="outline" disabled={saving()} onClick={() => answer(false)}>
          Don't allow
        </Button>
        <Button disabled={saving() || noneSelected()} onClick={() => answer(true)}>
          Allow
        </Button>
      </div>
    </section>
  );
}
