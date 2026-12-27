import { createTestRuntime, implementation, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { delayEffect } from "./Infrastructure/delay";
import { serverFailure } from "./Infrastructure/serverError";
import { resolvePullRequestEffect } from "./Infrastructure/sourceControlEffects";
import {
  getDefaultPullRequestLookup,
  type IPullRequestLookup,
  pullRequestHost,
  resolvePullRequest,
} from "./PullRequestCheckout";

const found = (Number: number) => ({
  Number,
  Title: `Change ${Number}`,
  Url: `https://github.com/example/repo/pull/${Number}`,
  BaseBranch: "main",
  HeadBranch: `change-${Number}`,
  State: "open" as const,
});

function dialog(answer: (reference: string) => ReturnType<typeof found>) {
  const waits: Array<() => void> = [];
  const asked: string[] = [];
  const runtime = createTestRuntime<IPullRequestLookup>(
    { $Id: "Lookup", ...getDefaultPullRequestLookup({ EnvironmentId: "env-1", Cwd: "/repo" }) },
    {
      implementations: [
        implementation(delayEffect, () => new Promise<void>((resolve) => waits.push(resolve))),
        implementation(resolvePullRequestEffect, (effect: { Reference: string }) => {
          asked.push(effect.Reference);
          return answer(effect.Reference);
        }),
      ],
    },
  );
  const look = (reference: string | null, typing: boolean) =>
    runtime.dispatch(resolvePullRequest, runtime.state, reference, typing);
  return { runtime, waits, asked, look };
}

describe("the pull request lookup", () => {
  it("looks up at once on opening, then only what was typed last", async () => {
    const at = dialog((reference) => found(Number(reference)));
    await at.look("4", false);
    expect(at.runtime.state.PullRequest).toEqual(found(4));

    void at.look("42", true);
    await settled();
    expect(at.runtime.state.PullRequest).toBeNull();
    const typed = at.look("421", true);
    await settled();
    at.waits.forEach((finish) => finish());
    await typed;
    expect(at.asked).toEqual(["4", "421"]);
    expect(at.runtime.state.PullRequest).toEqual(found(421));

    await at.look("421", true);
    expect(at.asked).toEqual(["4", "421"]);
  });

  it("shows why a lookup failed until the text changes", async () => {
    const at = dialog(() => {
      throw serverFailure("no such pull request");
    });
    await at.look("9", false);
    expect(at.runtime.state).toMatchObject({ PullRequest: null, Error: "no such pull request" });
    await at.look(null, true);
    expect(at.runtime.state).toMatchObject({ Reference: null, Error: null });
  });
});

it("names a reference by its own host when its URL is on another one", () => {
  const github = { kind: "github", name: "GitHub" };
  expect(pullRequestHost(github, "42")).toMatchObject({ Term: "pull request", Short: "PR" });
  expect(
    pullRequestHost(github, "https://gitlab.com/example/repo/-/merge_requests/42"),
  ).toMatchObject({ Kind: "gitlab", Provider: "GitLab", Term: "merge request", Short: "MR" });
  expect(pullRequestHost(null, null).Kind).toBeUndefined();
});
