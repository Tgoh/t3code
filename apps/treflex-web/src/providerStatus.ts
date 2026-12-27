// Follows apps/web/src/components/chat/ProviderStatusBanner.tsx.
import {
  formatProviderDriverKindLabel,
  getProviderStatusMessage,
  hasProviderSetup,
} from "@t3tools/client-runtime/provider-setup";
import { isProviderCheckPending } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ServerProvider } from "@t3tools/contracts";
import { action } from "treflex";

import type { IEnvironment } from "./Environment";

function incompatibleVersion(status: ServerProvider) {
  const compatibility = status.compatibilityAdvisory;
  if (status.status === "error" && status.auth.status === "unauthenticated") return null;
  return compatibility?.status === "broken" ||
    (status.status === "ready" && compatibility?.status === "unsupported")
    ? compatibility
    : null;
}

/** What a dismissal remembers: the same problem stays hidden, a changed one shows again. */
export function providerStatusKey(status: ServerProvider): string | null {
  if (status.status === "disabled") return null;
  const incompatible = incompatibleVersion(status);
  if (incompatible) {
    return [
      status.instanceId,
      incompatible.status,
      status.version ?? "",
      incompatible.message ?? "",
    ].join("\u0000");
  }
  if (status.status === "ready") return null;
  // Antigravity checks its sign-in when a session starts, so "unknown" is not a failure.
  if (
    status.driver === "antigravity" &&
    status.installed &&
    status.status === "warning" &&
    status.auth.status === "unknown"
  ) {
    return null;
  }
  return [status.instanceId, status.status, status.auth.status, status.message ?? ""].join(
    "\u0000",
  );
}

function guidedSetup(status: ServerProvider): "install" | "signIn" | null {
  if (isProviderCheckPending(status)) return null;
  if (!status.installed) return status.setup?.canInstall === true ? "install" : null;
  return status.auth.status === "unauthenticated" && status.setup?.canAuthenticate === true
    ? "signIn"
    : null;
}

export interface IProviderNotice {
  Key: string;
  InstanceId: string;
  Name: string;
  Title: string;
  Message: string;
  /** "setup" asks for an install or a sign-in; the others report a problem. */
  Kind: "setup" | "warning" | "error";
  /** Interrupts a screen reader. */
  Urgent: boolean;
  /** Whether a "warning" or "error" links to the provider's setup. */
  OffersSetup: boolean;
  DismissLabel: string;
}

export function providerNotice(
  status: ServerProvider,
  at: { Computer: string; CanManage: boolean; Dismissed: readonly string[] },
): IProviderNotice | null {
  const key = providerStatusKey(status);
  if (key === null || at.Dismissed.includes(key)) return null;
  const name = status.displayName?.trim() || formatProviderDriverKindLabel(status.driver);
  const held = { Key: key, InstanceId: status.instanceId, Name: name };
  const setup = at.CanManage ? guidedSetup(status) : null;
  if (setup !== null) {
    const installs = setup === "install";
    return {
      ...held,
      Title: `${name} is not ${installs ? "set up" : "signed in"} on ${at.Computer}`,
      Message: installs
        ? "Install it and sign in. It takes about a minute."
        : "Sign in to use it here.",
      Kind: "setup",
      Urgent: false,
      OffersSetup: true,
      DismissLabel: `Dismiss ${name} setup`,
    };
  }
  const incompatible = incompatibleVersion(status);
  const broken = incompatible?.status === "broken";
  const title = () => {
    if (status.status === "error" && status.auth.status === "unauthenticated") {
      return `${name} is unauthenticated`;
    }
    if (incompatible === null) return `${name} provider status`;
    return `${name} ${status.version ?? ""} is ${broken ? "known to be broken" : "unsupported"}`;
  };
  return {
    ...held,
    Title: title(),
    Message: incompatible?.message ?? getProviderStatusMessage(status),
    Kind: !broken && (status.status === "warning" || incompatible !== null) ? "warning" : "error",
    Urgent: incompatible === null || broken,
    OffersSetup: hasProviderSetup(status),
    DismissLabel: `Dismiss ${name} provider ${status.status}`,
  };
}

export const dismissProviderStatus = action(function* dismissProviderStatus(
  draft: IEnvironment,
  key: string,
) {
  const { DismissedProviderStatuses: dismissed } = draft.Local;
  if (!dismissed.includes(key)) dismissed.push(key);
});
