// Follows SecretProviderDialog.logic.ts and SecretsSettings.logic.ts in
// apps/web/src/components/settings.
import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import { configuredSecretSources } from "@t3tools/client-runtime/secret-request";
import {
  sourceControlClients,
  type SourceControlHostSettings,
  sourceControlHostSettingsFields,
} from "@t3tools/client-runtime/source-control-clients";
import {
  CLOUD_SPEECH_LABELS,
  CloudSpeechProvider,
  EasDeviceHostConfig,
  isSecretReference,
  type SecretProviderConfig,
  SecretProviderId,
  SecretProviderKind,
  secretReferencesInSettings,
  type ServerSettings,
  SimlockDeviceHostConfig,
  TextGeneratorConfig,
  UsageLimitSourceConfig,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const ONE_PASSWORD = SecretProviderKind.make("one_password");
const PROBE = SecretProviderId.make("probe");

const readable = (config: SecretProviderConfig) =>
  configuredSecretSources({ [PROBE]: config }).length > 0;

/** The provider's 1Password account, or null for a kind or config this build can't read. */
export function onePasswordAccount(config: SecretProviderConfig): string | null {
  if (config.kind !== ONE_PASSWORD || !readable(config)) return null;
  return (config.config as { account: string }).account;
}

export interface IProviderDraft {
  Name: string;
  Account: string;
}

export type IProviderIssues = { [Field in keyof IProviderDraft]?: string };

const decodeId = Schema.decodeOption(SecretProviderId);

/** Readable in settings.json, so adding a provider again under its old name restores what reads it. */
function idFromName(name: string): SecretProviderId | null {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64)
    .replace(/-$/, "");
  return Option.getOrNull(decodeId(slug));
}

/** For a name with no Latin letter or digit, which has no slug. */
function freeId(taken: ReadonlySet<string>): SecretProviderId {
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? "one-password" : `one-password-${n}`;
    if (!taken.has(id)) return SecretProviderId.make(id);
  }
}

/** The settings entry a draft adds, or replaces where `editing` names one, or what blocks it. */
export function providerFromDraft(
  draft: IProviderDraft,
  taken: ReadonlySet<string>,
  editing: SecretProviderId | null,
): { Id: SecretProviderId; Config: SecretProviderConfig } | { Issues: IProviderIssues } {
  const label = draft.Name.trim();
  const account = draft.Account.trim();
  const config = { kind: ONE_PASSWORD, label, config: { account } };
  const id = editing ?? idFromName(label) ?? freeId(taken);
  const issues: IProviderIssues = {};
  if (label === "") issues.Name = "Enter a name.";
  else if (editing === null && taken.has(id))
    issues.Name = "A secret provider with this name exists.";
  if (account === "") issues.Account = "Enter the 1Password account.";
  else if (!readable({ ...config, label: "Any" }))
    issues.Account =
      "1Password account must be a shorthand, sign-in address, or ID with no spaces.";
  return Object.keys(issues).length > 0 ? { Issues: issues } : { Id: id, Config: config };
}

export interface ISecretUse {
  Id: string;
  Label: string;
}

/** What reads from a secret provider, one name per field, in settings order. */
export function secretProviderUses(settings: ServerSettings, providerId: string): ISecretUse[] {
  const usesIn = (
    schema: Schema.Top,
    ownerId: string,
    owner: string,
    value: unknown,
  ): ISecretUse[] => {
    const labels = new Map(
      sourceControlHostSettingsFields(schema as SourceControlHostSettings).map((field) => [
        field.key,
        field.label,
      ]),
    );
    return secretReferencesInSettings(schema, value)
      .filter(({ reference }) => reference.provider === providerId)
      .map(({ field, key }) => ({
        Id: `${ownerId}:${field}:${key ?? ""}`,
        Label: `${owner} · ${key ?? labels.get(field) ?? field}`,
      }));
  };
  const reads = (value: unknown) => isSecretReference(value) && value.provider === providerId;

  return [
    ...Object.entries(settings.providerInstances).flatMap(([id, instance]) => {
      const client = getProviderClient(instance.driver);
      const owner = instance.displayName ?? client?.label ?? id;
      return [
        ...(client ? usesIn(client.settingsSchema, `provider:${id}`, owner, instance.config) : []),
        ...(instance.environment ?? [])
          .filter((variable) => reads(variable.value))
          .map(({ name }) => ({ Id: `provider:${id}:env:${name}`, Label: `${owner} · ${name}` })),
      ];
    }),
    ...sourceControlClients.definitions.flatMap((host) =>
      host.settings
        ? usesIn(
            host.settings,
            `source-control:${host.kind}`,
            host.label,
            settings.sourceControlHosts[host.kind],
          )
        : [],
    ),
    ...Object.entries(settings.usageLimitSources).flatMap(([id, source]) =>
      usesIn(UsageLimitSourceConfig, `usage-limit:${id}`, source.label ?? source.url, source),
    ),
    ...Object.entries(settings.textGenerators).flatMap(([id, generator]) =>
      usesIn(
        TextGeneratorConfig,
        `text-generator:${id}`,
        generator.label ?? generator.baseUrl,
        generator,
      ),
    ),
    ...settings.easDeviceHosts.flatMap((host) =>
      usesIn(EasDeviceHostConfig, `eas:${host.id}`, host.label, host),
    ),
    ...settings.simlockDeviceHosts.flatMap((host) =>
      usesIn(SimlockDeviceHostConfig, `simlock:${host.id}`, host.label, host),
    ),
    ...CloudSpeechProvider.literals
      .filter((provider) => reads(settings.cloudSpeechCredentials[provider]))
      .map((provider) => ({
        Id: `voice:${provider}`,
        Label: `Voice · ${CLOUD_SPEECH_LABELS[provider]}`,
      })),
  ];
}
