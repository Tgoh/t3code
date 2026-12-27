// Follows PublishRepositoryDialog, PUBLISH_PROVIDER_OPTIONS and getPublishProviderReadiness in
// apps/web/src/components/GitActionsControl.tsx.
import {
  isSourceControlProviderOffered,
  type OfferedSourceControlProviders,
} from "@t3tools/client-runtime/operations/projects";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { SourceControlDiscoveryResult } from "@t3tools/contracts";
import * as Option from "effect/Option";

/** What the server found out about a source control host, such as whether it's signed in. */
export interface IPublishProvider {
  Kind: string;
  Ready: boolean;
  /** What to do before publishing there; null once ready. */
  Hint: string | null;
  Account: string | null;
  Host: string | null;
}

export function publishProviders({
  sourceControlProviders,
}: Pick<SourceControlDiscoveryResult, "sourceControlProviders">): IPublishProvider[] {
  return sourceControlProviders.map((found) => {
    const hint =
      found.status !== "available"
        ? found.installHint
        : found.auth.status === "unauthenticated"
          ? (Option.getOrNull(found.auth.detail) ??
            `${found.label} is not authenticated. Open Settings -> Source control & issues for setup guidance.`)
          : null;
    return {
      Kind: found.kind,
      Ready: hint === null,
      Hint: hint,
      Account: Option.getOrNull(found.auth.account),
      Host: Option.getOrNull(found.auth.host),
    };
  });
}

export interface IPublishOption extends IPublishProvider {
  Label: string;
  PathPlaceholder: string;
}

const optionOf = (
  definition: (typeof sourceControlClients.definitions)[number],
  found: readonly IPublishProvider[],
): IPublishOption => ({
  ...(found.find((provider) => provider.Kind === definition.kind) ?? {
    Kind: definition.kind,
    Ready: false,
    Hint: "Provider status unavailable. Open Settings -> Source control & issues and rescan.",
    Account: null,
    Host: null,
  }),
  Label: definition.pickerLabel,
  PathPlaceholder: definition.repositoryPathHint,
});

/** The hosts this server offers, ready ones first. */
export function publishOptions(
  found: readonly IPublishProvider[],
  offered: OfferedSourceControlProviders | undefined,
): IPublishOption[] {
  return sourceControlClients.definitions
    .filter((definition) => isSourceControlProviderOffered(offered, definition.kind))
    .map((definition) => optionOf(definition, found))
    .sort((left, right) =>
      left.Ready === right.Ready ? left.Label.localeCompare(right.Label) : left.Ready ? -1 : 1,
    );
}

export const providerLabel = (kind: string): string => sourceControlClients.get(kind).pickerLabel;

/** Null when the host depends on the checkout, which only the server can tell. */
export const fixedPublishHost = (option: IPublishProvider): string | null =>
  sourceControlClients.get(option.Kind).publishHost(option.Host);

/** Whether a path names both an owner and a repository. */
export function isRepositoryPath(path: string): boolean {
  const [owner = "", ...name] = path.trim().split("/");
  return owner.trim() !== "" && name.join("/").trim() !== "";
}
