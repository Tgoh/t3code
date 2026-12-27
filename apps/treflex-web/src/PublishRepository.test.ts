import type { SourceControlDiscoveryResult } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { createTestRuntime, implementation, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { serverFailure } from "./Infrastructure/serverError";
import {
  type IPublished,
  publishHostEffect,
  publishProvidersEffect,
  publishRepositoryEffect,
} from "./Infrastructure/sourceControlEffects";
import {
  choosePublishProvider,
  getDefaultPublishRepository,
  type IPublishRepository,
  loadPublishProviders,
  publishRepository,
} from "./PublishRepository";
import { type IPublishProvider, isRepositoryPath, publishProviders } from "./publishProviders";

const provider = (kind: string, more: Partial<IPublishProvider> = {}): IPublishProvider => ({
  Kind: kind,
  Ready: true,
  Hint: null,
  Account: "me",
  Host: null,
  ...more,
});

const PUBLISHED: IPublished = {
  Provider: "github",
  Repository: "me/repo",
  Url: "https://example.invalid/me/repo",
  RemoteName: "origin",
  Branch: "main",
  Pushed: true,
};

const REQUEST = {
  Provider: "gitlab",
  Repository: "me/repo",
  Visibility: "private",
  RemoteName: "origin",
  Protocol: "ssh",
} as const;

const OFFERED = { github: true, gitlab: true } as never;

function dialog(
  found: IPublishProvider[],
  stubs: {
    host?: (kind: string) => string | null | Promise<string | null>;
    publish?: () => IPublished;
  } = {},
) {
  const sent: unknown[] = [];
  const runtime = createTestRuntime<IPublishRepository>(
    { $Id: "Publish", ...getDefaultPublishRepository({ EnvironmentId: "env-1", Cwd: "/repo" }) },
    {
      implementations: [
        implementation(publishProvidersEffect, () => found),
        implementation(publishHostEffect, (effect: { Provider: string }) =>
          (stubs.host ?? (() => null))(effect.Provider),
        ),
        implementation(publishRepositoryEffect, ({ $Type: _type, ...request }) => {
          sent.push(request);
          return (stubs.publish ?? (() => PUBLISHED))();
        }),
      ],
    },
  );
  return { runtime, sent };
}

describe("publishProviders", () => {
  it("says what each host needs before it can be published to", () => {
    const found = (more: object, auth: object = {}) => ({
      kind: "github",
      label: "GitHub",
      status: "available",
      installHint: "Install gh.",
      auth: {
        status: "authenticated",
        account: Option.some("me"),
        host: Option.none(),
        detail: Option.none(),
        ...auth,
      },
      ...more,
    });
    const hints = publishProviders({
      sourceControlProviders: [
        found({}),
        found({}, { status: "unknown" }),
        found({ status: "missing" }),
        found({}, { status: "unauthenticated", detail: Option.some("Run gh auth login.") }),
        found({}, { status: "unauthenticated" }),
      ],
    } as unknown as SourceControlDiscoveryResult).map((entry) => [entry.Ready, entry.Hint]);
    expect(hints).toEqual([
      [true, null],
      [true, null],
      [false, "Install gh."],
      [false, "Run gh auth login."],
      [
        false,
        "GitHub is not authenticated. Open Settings -> Source control & issues for setup guidance.",
      ],
    ]);
  });
});

it("needs both an owner and a name in the repository's path", () => {
  expect(["me/repo", "group/sub/repo", "me/", "/repo", "repo", ""].map(isRepositoryPath)).toEqual([
    true,
    true,
    false,
    false,
    false,
    false,
  ]);
});

describe("the publish dialog", () => {
  it("lists only the hosts this server offers, ready ones first, and picks the first ready one", async () => {
    const { runtime } = dialog([
      provider("github", { Ready: false, Hint: "Sign in." }),
      provider("gitlab"),
      provider("bitbucket"),
    ]);
    await runtime.dispatch(loadPublishProviders, runtime.state, OFFERED);
    expect(runtime.state.Options!.map((option) => [option.Kind, option.Ready])).toEqual([
      ["gitlab", true],
      ["github", false],
    ]);
    expect(runtime.state.Provider).toBe("gitlab");
  });

  it("picks no host when none is ready", async () => {
    const { runtime } = dialog([]);
    await runtime.dispatch(loadPublishProviders, runtime.state, OFFERED);
    expect(runtime.state.Options!.every((option) => !option.Ready)).toBe(true);
    expect(runtime.state.Provider).toBeNull();
  });

  it("keeps the picked host's address when an earlier one's arrives late", async () => {
    let answer = (_host: string) => {};
    const { runtime } = dialog([provider("gitlab"), provider("tanstack-source")], {
      host: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    const loading = runtime.dispatch(loadPublishProviders, runtime.state, {
      github: false,
      gitlab: true,
      "tanstack-source": true,
    } as never);
    await settled();
    expect([runtime.state.Provider, runtime.state.Host]).toEqual(["gitlab", null]);
    await runtime.dispatch(choosePublishProvider, runtime.state, runtime.state.Options![1]!);
    const picked = runtime.state.Host;
    expect(picked).not.toBeNull();
    answer("gitlab.example");
    await loading;
    expect([runtime.state.Provider, runtime.state.Host]).toEqual(["tanstack-source", picked]);
  });

  it("shows why publishing failed, and clears it for the next try", async () => {
    let fail = true;
    const { runtime, sent } = dialog([provider("gitlab")], {
      publish: () => {
        if (fail) throw serverFailure("name already exists");
        return PUBLISHED;
      },
    });
    await runtime.dispatch(loadPublishProviders, runtime.state, OFFERED);
    await runtime.dispatch(publishRepository, runtime.state, REQUEST);
    expect([runtime.state.Error, runtime.state.Published]).toEqual(["name already exists", null]);
    fail = false;
    await runtime.dispatch(publishRepository, runtime.state, REQUEST);
    expect([runtime.state.Error, runtime.state.Published]).toEqual([null, PUBLISHED]);
    expect(sent[0]).toMatchObject({ EnvironmentId: "env-1", Cwd: "/repo", ...REQUEST });
  });
});
