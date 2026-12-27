import { expect, it } from "vite-plus/test";

import {
  hostSummary,
  hostTone,
  type IDiscoveredHost,
  versionControlSummary,
  versionControlTone,
} from "./sourceControlDiscovery";

const host = (
  auth: Partial<IDiscoveredHost["Auth"]> = {},
  more: Partial<IDiscoveredHost> = {},
): IDiscoveredHost => ({
  Kind: "github",
  Label: "GitHub",
  Executable: "gh",
  Available: true,
  Version: null,
  InstallHint: "Install gh.",
  Auth: { Status: "authenticated", Account: null, Detail: null, Logins: [], ...auth },
  AppSignIn: false,
  ...more,
});

it("says what each provider needs, as stock does", () => {
  const login = { host: "github.com", account: "me", active: true, authenticated: true };
  const text = (held: IDiscoveredHost) => hostSummary(held);
  expect(text(host({}, { Available: false }))).toEqual({
    Kind: "text",
    Text: "Not available on this server: Install gh.",
  });
  expect(text(host({ Account: "me", Detail: "github.com" }))).toEqual({
    Kind: "account",
    Account: "me",
    Detail: "github.com",
  });
  expect(text(host({ Detail: "token" }))).toMatchObject({ Text: "Authenticated · token" });
  expect(text(host({ Status: "unauthenticated" }))).toEqual({ Kind: "sign-in", Tool: "gh" });
  expect(text(host({ Status: "unauthenticated", Logins: [login] }))).toMatchObject({
    Text: "Every GitHub host is turned off.",
  });
  expect(text(host({ Status: "unauthenticated" }, { Executable: null }))).toMatchObject({
    Text: "Available. Install gh.",
  });
  expect(text(host({ Status: "unknown", Detail: "timed out" }))).toMatchObject({
    Text: "Could not verify GitHub. timed out",
  });
});

it("marks only what can be used as ready", () => {
  expect(hostTone(host())).toBe("ready");
  expect(hostTone(host({ Status: "unknown" }))).toBe("idle");
  const git = { ...host(), Label: "Git", Implemented: true };
  expect(versionControlTone(git)).toBe("ready");
  expect(versionControlTone({ ...git, Available: false })).toBe("missing");
  const jujutsu = { ...git, Label: "Jujutsu", Implemented: false };
  expect(versionControlTone(jujutsu)).toBe("idle");
  expect(versionControlSummary(jujutsu)).toBe("Support for Jujutsu is coming soon.");
});
