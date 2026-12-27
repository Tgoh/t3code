import { action, type ActionGenerator, type Entity, openResource } from "treflex";
import { createProvider } from "treflex-solid";

declare module "treflex" {
  interface ResourceRegistry {
    "Details/MachineLoad": { type: "hostResources" };
  }
}

/** The details card's machine load rows, sampled only while the card shows them. */
export interface IMachineLoad extends Entity<IMachineLoad> {
  EnvironmentId: string;
}

export const followMachine = action(function* followMachine(draft: IMachineLoad): ActionGenerator {
  yield* openResource(draft, "Details/MachineLoad", {
    type: "hostResources",
    params: { EnvironmentId: draft.EnvironmentId },
  });
});

const formats = new Map<number, Intl.NumberFormat>();

export function formatFixed(value: number, digits: number): string {
  let format = formats.get(digits);
  if (format === undefined) {
    format = new Intl.NumberFormat(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      useGrouping: false,
    });
    formats.set(digits, format);
  }
  return format.format(value);
}

function rounded(value: number): { Value: number; Digits: number } {
  const two = Number(value.toFixed(2));
  if (two < 10) return { Value: two, Digits: 2 };
  const one = Number(value.toFixed(1));
  if (one < 100) return { Value: one, Digits: 1 };
  return { Value: Number(value.toFixed(0)), Digits: 0 };
}

const UNITS = ["KB", "MB", "GB", "TB"] as const;

// Follows formatBytes in apps/web/src/lib/formatBytes.ts.
export function formatBytes(value: number): string {
  if (Math.round(value) < 1_024) return `${formatFixed(Math.round(value), 0)} B`;
  let next = value / 1_024;
  let unit = 0;
  let scaled = rounded(next);
  // Pick the unit after rounding, so 1023.6 KB reads "1.00 MB", not "1024 KB".
  while (scaled.Value >= 1_024 && unit < UNITS.length - 1) {
    next /= 1_024;
    unit += 1;
    scaled = rounded(next);
  }
  return `${formatFixed(scaled.Value, scaled.Digits)} ${UNITS[unit]}`;
}

export default createProvider<IMachineLoad>("MachineLoad", { component: true });
