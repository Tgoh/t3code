import { DEFAULT_SERVER_SETTINGS, SecretProviderId, type ServerSettings } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { onePasswordAccount, providerFromDraft, secretProviderUses } from "./secretProviders";

const NONE = new Set<string>();
const draft = (Name: string, Account = "my.1password.com") => ({ Name, Account });

describe("a drafted secret provider", () => {
  it("is keyed by its name, and keeps its id when renamed", () => {
    const added = providerFromDraft(draft("  Work Vault! "), NONE, null);
    expect(added).toEqual({
      Id: "work-vault",
      Config: {
        kind: "one_password",
        label: "Work Vault!",
        config: { account: "my.1password.com" },
      },
    });
    const id = SecretProviderId.make("work-vault");
    expect(providerFromDraft(draft("Home"), new Set([id]), id)).toMatchObject({
      Id: id,
      Config: { label: "Home" },
    });
  });

  it("gets a free id where its name has no Latin letters", () => {
    expect(providerFromDraft(draft("金庫"), new Set(["one-password"]), null)).toMatchObject({
      Id: "one-password-2",
    });
  });

  it("names every field that blocks it", () => {
    expect(providerFromDraft(draft("", ""), NONE, null)).toEqual({
      Issues: { Name: "Enter a name.", Account: "Enter the 1Password account." },
    });
    const taken = providerFromDraft(draft("Work", "--help"), new Set(["work"]), null);
    expect(taken).toEqual({
      Issues: {
        Name: "A secret provider with this name exists.",
        Account: "1Password account must be a shorthand, sign-in address, or ID with no spaces.",
      },
    });
  });
});

it("shows no account for a kind this build can't read", () => {
  expect(
    onePasswordAccount({ kind: "other_vault", label: "Other", config: {} } as never),
  ).toBeNull();
});

it("finds the settings that read from a provider", () => {
  const from = (provider: string) => ({ provider, reference: "op://Vault/item/field" });
  const settings = {
    ...DEFAULT_SERVER_SETTINGS,
    sourceControlHosts: {
      github: { tokens: { "github.com": from("work"), "git.example.com": from("home") } },
    },
    cloudSpeechCredentials: { ...DEFAULT_SERVER_SETTINGS.cloudSpeechCredentials },
  } as unknown as ServerSettings;
  expect(secretProviderUses(settings, "work").map((use) => use.Label)).toEqual([
    "GitHub · github.com",
  ]);
  expect(secretProviderUses(settings, "gone")).toEqual([]);
});
