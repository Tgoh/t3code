import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type ProviderDriverKind,
  type ServerProvider,
  type ServerProviderState,
} from "@t3tools/contracts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { isProviderCheckPending } from "./state/providerInstanceDisplay.ts";

export function formatProviderDriverKindLabel(provider: ProviderDriverKind): string {
  return provider
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function hasProviderSetup(status: Pick<ServerProvider, "driver" | "setup">): boolean {
  return (
    status.driver === "antigravity" ||
    status.setup?.canAuthenticate === true ||
    status.setup?.canInstall === true
  );
}

/** Whether a model picker offers this provider's setup in place of, or beside, its models. */
export function offersProviderSetup(
  status: Pick<ServerProvider, "driver" | "setup" | "status" | "installed" | "auth">,
  picker: { readonly enabled: boolean; readonly ready: boolean; readonly hasModels: boolean },
): boolean {
  return (
    picker.enabled &&
    status.status !== "disabled" &&
    hasProviderSetup(status) &&
    (!picker.ready ||
      !status.installed ||
      status.auth.status === "unauthenticated" ||
      !picker.hasModels)
  );
}

/** Why Antigravity can't take a message for `model`, or null when it can or it isn't Antigravity. */
export function getAntigravitySendBlockReason(
  provider:
    | Pick<ServerProvider, "driver" | "installed" | "auth" | "models" | "status">
    | null
    | undefined,
  model: string,
  resolve: M = mSource,
): string | null {
  if (provider?.driver !== "antigravity") return null;
  if (isProviderCheckPending(provider)) {
    return resolve(msg`Checking ${{ name: "Antigravity" }}.`);
  }
  if (!provider.installed) {
    return resolve(msg("Install Antigravity in provider settings before sending."));
  }
  if (provider.auth.status === "unauthenticated") {
    return resolve(msg("Sign in to Antigravity in provider settings before sending."));
  }
  const slug = model.trim();
  if (slug.length === 0) return resolve(msg("Choose an Antigravity model before sending."));
  if (provider.auth.status === "unknown") return null;
  if (provider.models.length === 0) {
    return resolve(msg("Refresh Antigravity models in provider settings before sending."));
  }
  if (
    provider.status === "ready" &&
    slug !== ANTIGRAVITY_DEFAULT_MODEL &&
    !provider.models.some((entry) => entry.slug === slug || entry.aliases?.includes(slug))
  ) {
    return resolve(msg("That Antigravity model is no longer available. Choose another model."));
  }
  return null;
}

/** Components pass `useMessages()` so the message follows a language switch. */
export function getProviderStatusMessage(status: ServerProvider, resolve: M = mSource): string {
  if (
    status.auth.status !== "unauthenticated" &&
    status.compatibilityAdvisory?.status === "broken" &&
    status.compatibilityAdvisory.message
  ) {
    return status.compatibilityAdvisory.message;
  }
  if (status.message) return status.message;
  const providerName = status.displayName?.trim() || formatProviderDriverKindLabel(status.driver);
  if (!status.installed && hasProviderSetup(status)) {
    return resolve(
      msg`Open provider setup to install ${{ provider: formatProviderDriverKindLabel(status.driver) }} on this environment.`,
    );
  }
  if (status.auth.status === "unauthenticated") {
    if (hasProviderSetup(status)) {
      return status.driver === "antigravity"
        ? resolve(msg("Open provider setup to sign in with Google."))
        : resolve(msg("Open provider setup to sign in."));
    }
    return resolve(msg("Sign in via the CLI to authenticate again."));
  }
  return status.status === "ready"
    ? resolve(msg("No models are available for this provider."))
    : status.status === "error"
      ? resolve(msg`${{ provider: providerName }} provider is unavailable.`)
      : resolve(msg`${{ provider: providerName }} provider has limited availability.`);
}

export function describeUnavailableProvider(
  provider: {
    readonly displayName: string;
    readonly enabled: boolean;
    readonly isAvailable: boolean;
    readonly status: ServerProviderState;
    readonly snapshot: Pick<ServerProvider, "message">;
  },
  resolve: M = mSource,
): string {
  const label = provider.displayName;
  // An unavailable instance (a driver this build lacks or the policy leaves out) says why instead.
  if ((!provider.enabled && provider.isAvailable) || provider.status === "disabled") {
    return resolve(msg`${{ label }}: Disabled in settings.`);
  }
  if (provider.status === "ready" && provider.isAvailable) {
    return label;
  }
  const message = provider.snapshot.message?.trim();
  if (message) {
    return resolve(
      provider.status === "error"
        ? msg`${{ label }}: Unavailable. ${{ message }}`
        : provider.status === "warning"
          ? msg`${{ label }}: Limited. ${{ message }}`
          : msg`${{ label }}: Not ready. ${{ message }}`,
    );
  }
  return resolve(
    provider.status === "error"
      ? msg`${{ label }}: Unavailable.`
      : provider.status === "warning"
        ? msg`${{ label }}: Limited.`
        : msg`${{ label }}: Not ready.`,
  );
}
