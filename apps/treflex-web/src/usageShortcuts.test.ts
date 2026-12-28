import { expect, it } from "vite-plus/test";

import { usageShortcutView } from "./usageShortcuts";

it("changes only what the key names", () => {
  const shown = { Metric: "cost", Days: 30 } as const;
  expect(usageShortcutView("usage.tokens", shown)).toEqual({ Metric: "tokens", Days: 30 });
  expect(usageShortcutView("usage.period.week", shown)).toEqual({ Metric: "cost", Days: 7 });
  expect(usageShortcutView("usage.open", shown)).toBeNull();
});

it("keeps the period under Limits, and still takes the key", () => {
  const shown = { Metric: "limits", Days: 30 } as const;
  expect(usageShortcutView("usage.period.day", shown)).toEqual(shown);
});
