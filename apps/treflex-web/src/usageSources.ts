// Follows apps/web/src/components/settings/AddUsageLimitSourceDialog.logic.ts, and `canSave` in
// AddUsageLimitSourceDialog.tsx.
import type { SettingsSecretValue } from "@t3tools/contracts";
import { parseUrl } from "@t3tools/shared/url";

import type { IWireServerSettings } from "./Infrastructure/settings";

export type IUsageSources = IWireServerSettings["usageLimitSources"];
export type IUsageSourceKind = IUsageSources[string & keyof IUsageSources]["kind"];

export interface IUsageSourceDraft {
  Kind: IUsageSourceKind;
  Url: string;
  Key: SettingsSecretValue;
  Label: string;
}

const keyOf = (key: SettingsSecretValue) => (typeof key === "string" ? key.trim() : key);

export function canAddUsageSource(draft: IUsageSourceDraft): boolean {
  const url = draft.Url.trim();
  if (draft.Kind !== "http") return url !== "" && keyOf(draft.Key) !== "";
  const endpoint = parseUrl(url);
  return (
    endpoint !== null &&
    /^https?:$/.test(endpoint.protocol) &&
    endpoint.username === "" &&
    endpoint.password === ""
  );
}

/** Adding a source that's saved already replaces it, which is how its key is changed. */
export function usageSourceId(kind: IUsageSourceKind, url: string, sources: IUsageSources): string {
  const saved = Object.entries(sources).find(
    ([, source]) => source.kind === kind && source.url === url,
  );
  if (saved !== undefined) return saved[0];
  const slug = (parseUrl(url)?.host ?? url)
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = `${kind}-${slug || "source"}`;
  let id = base;
  for (let suffix = 2; id in sources; suffix += 1) id = `${base}-${suffix}`;
  return id;
}

export const newUsageSource = (draft: IUsageSourceDraft) => ({
  kind: draft.Kind,
  ...(draft.Label.trim() === "" ? {} : { label: draft.Label.trim() }),
  url: draft.Url.trim(),
  managementKey: keyOf(draft.Key),
  enabled: true,
});
