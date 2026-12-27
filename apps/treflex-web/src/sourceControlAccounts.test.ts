import { describe, expect, it } from "vite-plus/test";

import {
  changedHosts,
  hostLogins,
  hostRules,
  newRuleAccount,
  ruleCandidates,
  ruleChange,
} from "./sourceControlAccounts";
import type { ILogin } from "./sourceControlDiscovery";

const login = (account: string, more: Partial<ILogin> = {}): ILogin => ({
  host: "github.com",
  account,
  active: false,
  authenticated: true,
  ...more,
});

describe("a host's choices", () => {
  it("pin an account, keep the other hosts, and go once back on the defaults", () => {
    const other = { "ghe.acme.test": { enabled: false } };
    const pinned = changedHosts(other, "github.com", { account: "work" });
    expect(pinned).toEqual({ ...other, "github.com": { enabled: true, account: "work" } });
    const off = changedHosts(pinned, "github.com", { enabled: false });
    expect(off["github.com"]).toEqual({ enabled: false, account: "work" });
    expect(changedHosts(off, "github.com", { enabled: true, account: null })).toEqual(other);
  });

  it("keep their overrides through other changes until each is cleared", () => {
    const owner = changedHosts({}, "github.com", ruleChange(undefined, "owner", " Acme ", "work"));
    const both = changedHosts(
      owner,
      "github.com",
      ruleChange(owner["github.com"], "repository", "Acme/Web", "docs"),
    );
    const pinned = changedHosts(both, "github.com", { account: "me" });
    expect(hostRules(pinned["github.com"])).toEqual([
      { Kind: "owner", Name: "acme", Account: "work" },
      { Kind: "repository", Name: "acme/web", Account: "docs" },
    ]);
    const one = changedHosts(
      pinned,
      "github.com",
      ruleChange(pinned["github.com"], "owner", "acme", null),
    );
    const none = changedHosts(one, "github.com", {
      ...ruleChange(one["github.com"], "repository", "acme/web", null),
      account: null,
    });
    expect(none).toEqual({});
  });
});

describe("a host's logins", () => {
  it("leave out broken ones and the token variable, and name the active one", () => {
    const [group] = hostLogins(
      [
        login("me"),
        login("work", { active: true }),
        login("old", { authenticated: false }),
        login("env", { environmentVariable: "GH_TOKEN" }),
      ],
      {},
    );
    expect(group).toMatchObject({
      Host: "github.com",
      Active: "work",
      Selectable: ["me", "work"],
      EnvironmentVariable: "GH_TOKEN",
    });
    expect(group!.Broken.map((entry) => entry.account)).toEqual(["old"]);
  });

  it("keep a host that's no longer signed in while it has overrides to clear", () => {
    const groups = hostLogins([login("me")], {
      "ghe.acme.test": { enabled: true, repositories: { "acme/web": "work" } },
      "ghe.other.test": { enabled: true, account: "pinned" },
    });
    expect(groups.map((group) => group.Host)).toEqual(["github.com", "ghe.acme.test"]);
  });

  it("start a new override on one other than the login in use", () => {
    const [group] = hostLogins([login("me", { active: true }), login("work")], {});
    const choice = { enabled: true, owners: { acme: "work" } };
    expect(newRuleAccount(group!, choice, "owner", "other")).toBe("work");
    expect(newRuleAccount(group!, choice, "repository", "acme/web")).toBe("me");
  });
});

it("offers overrides for the projects on that host which have none yet", () => {
  const identity = (url: string, owner: string, name: string) =>
    ({
      canonicalKey: `github.com/${owner}/${name}`,
      locator: { source: "git-remote", remoteName: "origin", remoteUrl: url },
      provider: "github",
      owner,
      name,
    }) as never;
  const projects = [
    identity("https://github.com/Acme/Web.git", "Acme", "Web"),
    identity("https://github.com/acme/docs.git", "acme", "docs"),
    null,
  ];
  const choice = { enabled: true, repositories: { "acme/docs": "work" } };
  expect(ruleCandidates("github", "github.com", projects, choice)).toEqual({
    Owners: ["acme"],
    Repositories: ["acme/web"],
  });
  expect(ruleCandidates("gitlab", "github.com", projects, choice).Owners).toEqual([]);
});
