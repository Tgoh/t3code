import type { ProviderRuntimeModeLimit } from "@t3tools/contracts";
import { createTestRuntime, implementation, settled } from "treflex";
import { expect, it } from "vite-plus/test";

import { modeLimitsEffect } from "./Infrastructure/modeLimits";
import { clockNowEffect } from "./Infrastructure/preferences";
import { serverFailure } from "./Infrastructure/serverError";
import { getDefaultModeLimits, type IModeLimits, loadModeLimits } from "./modeLimits";

const NO_AUTO: ProviderRuntimeModeLimit[] = [{ mode: "auto", reason: "project-settings" }];

function asker(
  answer: (cwd: string) => ProviderRuntimeModeLimit[] | Promise<ProviderRuntimeModeLimit[]>,
) {
  const asked: string[] = [];
  const clock = { Now: 0 };
  const runtime = createTestRuntime<IModeLimits>(
    { $Id: "Limits", ...getDefaultModeLimits() },
    {
      implementations: [
        implementation(modeLimitsEffect, (effect: { Cwd: string }) => {
          asked.push(effect.Cwd);
          return answer(effect.Cwd);
        }),
        implementation(clockNowEffect, () => clock.Now),
      ],
    },
  );
  return {
    asked,
    limits: () => runtime.state.Limits,
    load: (Cwd: string, now: number) => {
      clock.Now = now;
      return runtime.dispatch(loadModeLimits, runtime.state, {
        EnvironmentId: "env-1",
        InstanceId: "claude",
        Cwd,
      });
    },
  };
}

it("asks again only once the answer is five seconds old, keeping it meanwhile", async () => {
  const { load, asked, limits } = asker(() => NO_AUTO);
  await load("a", 0);
  await load("a", 4_999);
  expect(asked).toEqual(["a"]);
  void load("a", 5_000);
  expect(limits()).toEqual(NO_AUTO);
  await settled();
  expect(asked).toEqual(["a", "a"]);
});

it("drops one folder's limits at once for another's, whose answer it takes over a late one", async () => {
  let answerFirst!: (limits: ProviderRuntimeModeLimit[]) => void;
  const { load, limits } = asker((cwd) =>
    cwd === "a" ? new Promise((resolve) => (answerFirst = resolve)) : [],
  );
  const first = load("a", 0);
  await load("b", 1);
  answerFirst(NO_AUTO);
  await first;
  await settled();
  expect(limits()).toEqual([]);
});

it("rules nothing out when the server can't say, and asks at the next chance", async () => {
  let fails = false;
  const { load, asked, limits } = asker(() => {
    if (fails) throw serverFailure("gone");
    return NO_AUTO;
  });
  await load("a", 0);
  fails = true;
  await load("a", 5_000);
  expect(limits()).toEqual([]);
  await load("a", 5_001);
  expect(asked).toHaveLength(3);
});
