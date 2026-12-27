import type { VcsActionState } from "@t3tools/client-runtime/state/vcs";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";

import { startResource } from "../testing/sessionSwap";
import { gitProgress } from "./gitProgress";
import { runTracked } from "./sourceControl";

vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);

const REPO = { EnvironmentId: "env-1", Cwd: "/repo" };

it("shows one folder's git work to every thread on it, and to one that opens later", async () => {
  const labels = (resource: ReturnType<typeof startResource>) =>
    resource.values.map((value) => (value as VcsActionState).currentLabel);
  const follow = (folder: typeof REPO) => startResource((context) => gitProgress(folder, context));
  const first = follow(REPO);
  const elsewhere = follow({ ...REPO, Cwd: "/other" });
  let finish = (_result: string) => {};
  const finished = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const command = { label: "test", run: () => Effect.promise(() => finished) };
  const work = runTracked(REPO, { operation: "pull", label: "Pulling" }, command, {});
  const second = follow(REPO);
  expect([labels(first), labels(second), labels(elsewhere)]).toEqual([
    [null, "Pulling"],
    ["Pulling"],
    [null],
  ]);
  finish("done");
  expect(await work).toBe("done");
  expect([labels(first), labels(second)]).toEqual([
    [null, "Pulling", null],
    ["Pulling", null],
  ]);
});
