// Follows apps/web/src/components/usage/usageShortcuts.ts.
import type { KeybindingCommand } from "@t3tools/contracts";

import type { IPreferences } from "./Infrastructure/preferences";
import { type IUsageMetric, METRICS, usageMetric } from "./UsagePage";

export const METRIC_COMMANDS: Record<IUsageMetric, KeybindingCommand> = {
  cost: "usage.cost",
  tokens: "usage.tokens",
  limits: "usage.limits",
};

export const PERIOD_COMMANDS: readonly { Days: number; Command: KeybindingCommand }[] = [
  { Days: 1, Command: "usage.period.day" },
  { Days: 7, Command: "usage.period.week" },
  { Days: 30, Command: "usage.period.month" },
  { Days: 90, Command: "usage.period.quarter" },
];

/** What a command shows on the Usage page, or null for a command that isn't the page's. */
export function usageShortcutView(
  command: KeybindingCommand,
  shown: IPreferences["Usage"],
): IPreferences["Usage"] | null {
  const metric = METRICS.find((entry) => METRIC_COMMANDS[entry] === command);
  if (metric !== undefined) return { ...shown, Metric: metric };
  const period = PERIOD_COMMANDS.find((entry) => entry.Command === command);
  if (period === undefined) return null;
  // Limits have no period, but the key is still the page's, so the browser mustn't take it.
  return usageMetric(shown.Metric) === "limits" ? { ...shown } : { ...shown, Days: period.Days };
}
