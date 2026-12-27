// Follows itemSummary, itemStatusDot and authPresentation in
// apps/web/src/components/settings/SourceControlSettings.tsx.
import { sourceControlInstallHintText } from "@t3tools/client-runtime/contract-labels";
import type { SourceControlDiscoveryResult, SourceControlProviderAuth } from "@t3tools/contracts";
import * as Option from "effect/Option";

export type ILogin = NonNullable<SourceControlProviderAuth["accounts"]>[number];

export interface IDiscoveredTool {
  Kind: string;
  Label: string;
  Executable: string | null;
  Available: boolean;
  Version: string | null;
  InstallHint: string;
}

export interface IVersionControl extends IDiscoveredTool {
  /** False for one T3 Code finds but can't use yet. */
  Implemented: boolean;
}

export interface IDiscoveredHost extends IDiscoveredTool {
  Auth: {
    Status: SourceControlProviderAuth["status"];
    Account: string | null;
    Detail: string | null;
    Logins: ILogin[];
  };
  /** The server can sign in through the host's own app. */
  AppSignIn: boolean;
}

export interface IDiscovery {
  VersionControl: IVersionControl[];
  Hosts: IDiscoveredHost[];
}

type IFound = SourceControlDiscoveryResult["versionControlSystems" | "sourceControlProviders"];

const toolOf = (found: IFound[number]): IDiscoveredTool => ({
  Kind: found.kind,
  Label: found.label,
  Executable: found.executable ?? null,
  Available: found.status === "available",
  Version: Option.getOrNull(found.version),
  InstallHint: sourceControlInstallHintText(found.installHint),
});

export const discoveryOf = (result: SourceControlDiscoveryResult): IDiscovery => ({
  VersionControl: result.versionControlSystems.map((found) => ({
    ...toolOf(found),
    Implemented: found.implemented,
  })),
  Hosts: result.sourceControlProviders.map((found) => ({
    ...toolOf(found),
    Auth: {
      Status: found.auth.status,
      Account: Option.getOrNull(found.auth.account),
      Detail: Option.getOrNull(found.auth.detail),
      Logins: (found.auth.accounts ?? []).map((login) => ({ ...login })),
    },
    AppSignIn: found.appSignIn === true,
  })),
});

export type IToolTone = "ready" | "missing" | "idle";

export const versionControlTone = (tool: IVersionControl): IToolTone =>
  !tool.Implemented ? "idle" : tool.Available ? "ready" : "missing";

export const hostTone = (host: IDiscoveredHost): IToolTone =>
  host.Available && host.Auth.Status === "authenticated" ? "ready" : "idle";

const notInstalled = (tool: IDiscoveredTool) => `Not available on this server: ${tool.InstallHint}`;

export const versionControlSummary = (tool: IVersionControl): string =>
  !tool.Implemented
    ? `Support for ${tool.Label} is coming soon.`
    : tool.Available
      ? "Available"
      : notInstalled(tool);

export type IHostSummary =
  | { Kind: "text"; Text: string }
  /** The account is shown hidden until it's pressed. */
  | { Kind: "account"; Account: string; Detail: string | null }
  | { Kind: "sign-in"; Tool: string };

export function hostSummary(host: IDiscoveredHost): IHostSummary {
  const { Status, Account, Detail, Logins } = host.Auth;
  const text = (Text: string): IHostSummary => ({ Kind: "text", Text });
  if (!host.Available) return text(notInstalled(host));
  if (Status === "authenticated") {
    if (Account !== null) return { Kind: "account", Account, Detail };
    return text(Detail === null ? "Authenticated" : `Authenticated · ${Detail}`);
  }
  if (Status === "unauthenticated") {
    if (host.Executable === null) return text(`Available. ${host.InstallHint}`);
    if (Logins.some((login) => login.authenticated))
      return text(Detail ?? `Every ${host.Label} host is turned off.`);
    return { Kind: "sign-in", Tool: host.Executable };
  }
  return text(`Could not verify ${host.Label}. ${Detail ?? host.InstallHint}`);
}
