// Follows apps/web/src/components/usage/UsageModelDialog.tsx.
import { USAGE_CONTRACT_VERSION } from "@t3tools/contracts";
import { formatPercent, formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import {
  type EnvironmentUsage,
  isModelCostUnknown,
  mergeUsage,
  type ModelTotals,
} from "@t3tools/shared/usageMerge";
import { createMemo, For, Show } from "solid-js";

import { ProviderIcon } from "./brand";
import type { IWireUsageInput } from "./Infrastructure/settings";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import {
  cacheHitRate,
  costPerMillionTokens,
  costTypeSegments,
  speedCostSegments,
  thinkingTokenSegments,
} from "./usageChart";
import { UsageChart } from "./UsageProviderChart";
import { PROVIDERS } from "./usageProviders";
import { ShareBar, SpeedPremium } from "./UsageShareBar";

export const usageModelKey = (model: Pick<ModelTotals, "provider" | "model">) =>
  `${model.provider}:${model.model}`;

export function UsageModelDialog(props: {
  model: ModelTotals;
  usage: EnvironmentUsage;
  metric: "cost" | "tokens";
  input: IWireUsageInput;
  onSetPrice: () => void;
  onClose: () => void;
}) {
  const usage = createMemo(() => {
    const { provider, model } = props.model;
    const { summary } = props.usage;
    const buckets = summary.buckets.filter(
      (bucket) => bucket.provider === provider && bucket.model === model,
    );
    return mergeUsage(
      [{ ...props.usage, summary: { ...summary, buckets } }],
      USAGE_CONTRACT_VERSION,
    );
  });
  const costUnknown = () => isModelCostUnknown(props.model);
  const stats = () => {
    const perMillion = costPerMillionTokens(props.model);
    const hitRate = cacheHitRate(props.model);
    return [
      { Label: "Cost", Value: costUnknown() ? "Unpriced" : formatUsd(props.model.costUsd) },
      { Label: "Tokens", Value: formatTokens(props.model.totalTokens) },
      ...(perMillion === null ? [] : [{ Label: "Per 1M tokens", Value: formatUsd(perMillion) }]),
      ...(hitRate === null ? [] : [{ Label: "Cache hit", Value: formatPercent(hitRate) }]),
    ];
  };
  const provider = () => PROVIDERS[props.model.provider];
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup size="3xl">
        <DialogHeader>
          <div class="flex items-center gap-2">
            <ProviderIcon driver={provider().Driver} size={20} />
            <DialogTitle>{props.model.model}</DialogTitle>
          </div>
          <DialogDescription>
            {provider().Label}
            {costUnknown() ? "" : ` · ${formatPercent(props.model.costShare)} of cost`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div class="flex flex-col gap-8">
            <dl class="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <For each={stats()}>
                {(stat) => (
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <dt class="text-xs text-muted-foreground">{stat.Label}</dt>
                    <dd class="text-2xl font-semibold text-foreground">{stat.Value}</dd>
                  </div>
                )}
              </For>
            </dl>
            <div class="flex flex-col gap-1">
              <UsageChart
                usage={usage()}
                providers={[props.model.provider]}
                isLoading={() => false}
                emptyText=""
                // Unpriced cost is unknown, not zero, so its trend shows tokens.
                metric={costUnknown() ? "tokens" : props.metric}
                input={props.input}
              />
            </div>
            <div class="grid gap-x-10 gap-y-8 sm:grid-cols-2">
              <Show when={!costUnknown()}>
                <ShareBar
                  label="Cost by type"
                  segments={costTypeSegments(usage().categoryCost)}
                  format={formatUsd}
                />
              </Show>
              <ShareBar
                label="Tokens by type"
                segments={thinkingTokenSegments(props.model.tokens)}
                format={formatTokens}
              />
              <Show when={usage().speedCost.fast + usage().speedCost.ultrafast > 0}>
                <ShareBar
                  label="Cost by speed"
                  segments={speedCostSegments(usage().speedCost)}
                  format={formatUsd}
                  aside={<SpeedPremium premiumUsd={usage().speedCost.premium} />}
                />
              </Show>
            </div>
          </div>
        </DialogPanel>
        <Show when={props.model.unpricedTokens > 0}>
          <DialogFooter variant="bare" class="items-center">
            <span class="text-xs text-muted-foreground sm:flex-1">
              {Math.round(props.model.unpricedTokens) === 1
                ? "1 token has no known price"
                : `${formatTokens(props.model.unpricedTokens)} tokens have no known price`}
            </span>
            <Button onClick={props.onSetPrice}>Set price</Button>
          </DialogFooter>
        </Show>
      </DialogPopup>
    </Dialog>
  );
}
