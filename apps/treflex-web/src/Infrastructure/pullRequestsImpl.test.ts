import { expect, it, vi } from "vite-plus/test";

import { labelPullRequestEffect, updatePullRequestEffect } from "./pullRequests";
import { pullRequestImplementations } from "./pullRequestsImpl";
import { isServerError } from "./serverError";

const sent = vi.hoisted(
  () => [] as { Environment: string; answer: () => void; refuse: (reason: Error) => void }[],
);

vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);
vi.mock("./commandsImpl", () => ({
  inEnvironment: (Environment: string) =>
    new Promise<void>((answer, refuse) => sent.push({ Environment, answer, refuse })),
}));

const run = (type: string, environmentId: string, Input: object) => {
  const held = pullRequestImplementations.find((entry) => entry.type === type)!;
  return Promise.resolve(
    held.fn({
      EnvironmentId: environmentId,
      Reference: { ProjectId: "p", Host: "github.com", Repository: "acme/app", Number: 7 },
      Input,
    } as never),
  );
};

const turns = async () => {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
};

it("sends an environment's changes one at a time, past one whose answer can't be read", async () => {
  const first = run(updatePullRequestEffect.type, "a", { body: "one" }).catch(isServerError);
  const second = run(labelPullRequestEffect.type, "a", { labels: ["bug"], applied: true });
  void run(updatePullRequestEffect.type, "b", { body: "elsewhere" });
  await turns();
  expect(sent.map((write) => write.Environment)).toEqual(["a", "b"]);
  sent[0]!.refuse(new TypeError("Missing key"));
  expect(await first).toBe(true);
  await turns();
  expect(sent.map((write) => write.Environment)).toEqual(["a", "b", "a"]);
  sent[2]!.answer();
  await second;
});
