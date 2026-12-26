import {
  action,
  type ActionGenerator,
  createTestRuntime,
  type Entity,
  handOff,
  implementation,
  settled,
} from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { environmentInfo } from "./Infrastructure/environmentInfo";
import { toastEffect } from "./Infrastructure/toasts";
import { getDefaultRoot, type IRoot, load } from "./Root";

const fail = action(function* fail(_draft: Entity): ActionGenerator {
  throw new TypeError("a bug");
});

const failBelow = action(function* failBelow(draft: IRoot, leaves: boolean): ActionGenerator {
  yield* handOff(fail(draft.Environments[0]!));
  if (leaves) draft.Environments = [];
});

describe("a failure nothing else takes", () => {
  const boot = () => {
    const toasted = vi.fn();
    const runtime = createTestRuntime<IRoot>(
      { ...getDefaultRoot("Root"), Environments: [{ $Id: "Env" }] } as never,
      {
        allowFailures: true,
        implementations: [
          implementation(toastEffect, toasted),
          implementation(environmentInfo, () => {
            throw new TypeError("offline");
          }),
        ],
      },
    );
    return { runtime, toasted };
  };

  it("toasts from below the root", async () => {
    const { runtime, toasted } = boot();
    await runtime.dispatch(failBelow, runtime.state, false);
    await settled();
    expect(toasted.mock.lastCall?.[0]).toMatchObject({ Kind: "error", Description: "a bug" });
  });

  it("stays quiet for an entity that has gone, and for the root's own load", async () => {
    const { runtime, toasted } = boot();
    await runtime.dispatch(failBelow, runtime.state, true);
    await expect(runtime.dispatch(load, runtime.state)).rejects.toThrow("offline");
    await settled();
    expect(toasted).not.toHaveBeenCalled();
  });
});
