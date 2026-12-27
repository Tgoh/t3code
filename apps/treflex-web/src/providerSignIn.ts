// Follows ProviderSetupSection.tsx, ProviderAuthenticationSection.tsx, CodexSetupSection.tsx and
// CodexSetupSection.logic.ts in apps/web/src/components/settings.
import { isProviderCheckPending } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ProviderAuthState, ProviderInstallState } from "@t3tools/contracts";

import type { ISignInOutcome, IStartedInstall } from "./Infrastructure/providerSetup";
import type { IWireServerConfig } from "./Infrastructure/settings";
import { configText } from "./providerFields";

type IProvider = IWireServerConfig["providers"][number];

const SAVED_ACCOUNT = "chatgpt-profile:";
export const CHANGE_ACCOUNT = "chatgpt-change-account";

const INSTALLING = new Set<ProviderInstallState["phase"]>([
  "downloading",
  "extracting",
  "verifying",
]);
const SIGNING_IN = new Set<ProviderAuthState["phase"]>(["starting", "waiting", "verifying"]);

export const isInstalling = (install: ProviderInstallState | null) =>
  install !== null && INSTALLING.has(install.phase);

export const isSigningIn = (auth: ProviderAuthState | null) =>
  auth !== null && SIGNING_IN.has(auth.phase);

export const isSignedIn = (
  provider: Pick<IProvider, "auth"> | undefined,
  auth: ProviderAuthState | null,
) =>
  provider?.auth.status === "authenticated" ||
  (provider?.auth.status === "unknown" && auth?.phase === "succeeded");

export const signInUrl = (auth: ProviderAuthState | null): string | null =>
  auth?.interaction?.type === "browser" || auth?.interaction?.type === "deviceCode"
    ? auth.interaction.url
    : (auth?.authorizationUrl ?? null);

/** Whether the sign-in ends on something the user pastes back. */
export const takesCallback = (auth: ProviderAuthState | null) =>
  signInUrl(auth) !== null &&
  (auth?.interaction?.type === "browser"
    ? auth.interaction.acceptsCallback === true
    : !auth?.interaction);

/** Null while it runs. */
export const installEnd = (install: ProviderInstallState): IStartedInstall => ({
  OperationId: install.operationId,
  Ready: isInstalling(install)
    ? null
    : install.phase !== "failed" &&
      install.phase !== "cancelled" &&
      install.installedVersion !== null,
});

/** The stream can still carry the install before this one, so only its own operation ends it. */
export function installReady(
  install: ProviderInstallState,
  operationId: string | null,
): boolean | undefined {
  if (install.operationId !== operationId) return undefined;
  return installEnd(install).Ready ?? undefined;
}

export function signInOutcome(auth: ProviderAuthState, flowId: string): ISignInOutcome | undefined {
  if (auth.flowId !== flowId) return undefined;
  return auth.phase === "succeeded" || auth.phase === "failed" || auth.phase === "cancelled"
    ? auth.phase
    : undefined;
}

/** The flow's page once it waits on the browser, or null when it ends without one. */
export function signInPage(auth: ProviderAuthState, flowId: string): string | null | undefined {
  if (auth.flowId !== flowId) return undefined;
  if (signInOutcome(auth, flowId) !== undefined) return null;
  return auth.phase === "waiting" ? (signInUrl(auth) ?? undefined) : undefined;
}

export const isOutdated = (install: ProviderInstallState) =>
  install.installedVersion !== null &&
  install.source !== "local" &&
  install.version !== null &&
  install.version !== install.installedVersion;

const megabytes = (bytes: number) =>
  (bytes / 1_000_000).toLocaleString(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

const downloading = (install: ProviderInstallState) =>
  install.totalBytes === null
    ? `Downloading ${megabytes(install.downloadedBytes)} MB.`
    : `Downloading ${megabytes(install.downloadedBytes)} MB of ${megabytes(install.totalBytes)} MB.`;

export interface IRuntimeView {
  Message: string;
  /** What the server says besides, once nothing runs. */
  Note: string | null;
  Installed: boolean;
  /** The install button's label, or null where there's nothing to install. */
  Install: string | null;
}

export function runtimeView(input: {
  Name: string;
  Provider: Pick<IProvider, "installed" | "status" | "auth" | "setup" | "driver">;
  Install: ProviderInstallState | null;
  /** Antigravity's own path, which an install leaves alone. */
  CustomBinary: boolean;
  Enabled: boolean;
  /** T3 Code can also download a runtime of its own beside a CLI on PATH. */
  ManagedRuntime: boolean;
}): IRuntimeView {
  const { Name, Provider, Install, CustomBinary } = input;
  const active = isInstalling(Install);
  const Installed =
    Provider.installed || (!CustomBinary && Install !== null && Install.installedVersion !== null);
  const checking =
    !Installed && isProviderCheckPending(Provider as Parameters<typeof isProviderCheckPending>[0]);
  const message = () => {
    if (Install === null || Install.phase === "verifying" || (checking && !active)) {
      return `Checking ${Name}.`;
    }
    if (Install.phase === "downloading") return downloading(Install);
    if (Install.phase === "extracting") return `Extracting ${Name}.`;
    if (Installed) return "Installed.";
    if (CustomBinary) {
      return input.Enabled
        ? `The configured ${Name} binary is unavailable.`
        : `The configured ${Name} binary has not been checked.`;
    }
    return Install.totalBytes
      ? `${Math.ceil(Install.totalBytes / 1_000_000)} MB download.`
      : "Not installed.";
  };
  const Message = message();
  const downloaded = Install?.installedVersion != null;
  // The vendors' own scripts stop at an installed CLI, so they can't install it again.
  const reinstalls = downloaded && Provider.driver !== "claudeAgent" && Provider.driver !== "codex";
  const offered =
    !active &&
    !checking &&
    Provider.setup?.canInstall === true &&
    !CustomBinary &&
    (input.ManagedRuntime || !Installed || reinstalls);
  const label = () => {
    if (downloaded) {
      return Install.version !== null && Install.version !== Install.installedVersion
        ? `Update ${Name}`
        : `Reinstall ${Name}`;
    }
    if (Install?.phase === "failed" || Install?.phase === "cancelled") return "Retry installation";
    return Installed ? "Install managed runtime" : `Install ${Name}`;
  };
  return {
    Message,
    Note: !active && Install?.message && Install.message !== Message ? Install.message : null,
    Installed,
    Install: offered ? label() : null,
  };
}

export interface IAccountView {
  Description: string;
  Active: boolean;
  SignedIn: boolean;
  /** The sign-in button's label, or null where it isn't offered. */
  SignIn: string | null;
  /** The provider can only be set up outside T3 Code. */
  External: boolean;
  Discovering: boolean;
}

export function accountView(input: {
  Provider: Pick<IProvider, "driver" | "auth" | "setup">;
  Auth: ProviderAuthState | null;
  Failed: boolean;
  EnvironmentLabel: string;
}): IAccountView {
  const { Provider, Auth } = input;
  const interaction = Auth?.interaction;
  const Active = isSigningIn(Auth);
  const SignedIn = isSignedIn(Provider, Auth);
  const idle = !Active && !SignedIn;
  const acp = Provider.driver === "acpRegistry";
  const Discovering = acp && idle && !input.Failed && Auth?.methods === undefined;
  const External =
    idle && (Provider.setup?.canAuthenticate === false || (acp && Auth?.methods?.length === 0));
  const credentials =
    Provider.driver === "antigravity" &&
    (Provider.auth.type === "gemini-api-key" || Provider.auth.type === "agent-platform");
  const activeText = () => {
    if (Auth?.phase === "starting") {
      return Auth.message ?? (credentials ? "Connecting…" : "Starting sign-in…");
    }
    if (!interaction && Auth?.message) return Auth.message;
    if (Auth?.phase === "verifying") {
      return credentials ? "Checking credentials and loading models…" : "Checking your account…";
    }
    if (interaction?.type === "terminal") return "Complete sign-in in the terminal below.";
    if (interaction?.type === "credentials") return "Enter your credentials below.";
    return "Finish signing in in your browser.";
  };
  const description = () => {
    if (Active) return activeText();
    if (SignedIn) return "Signed in.";
    if (Discovering) return "Discovering sign-in methods…";
    if (External) {
      return "No in-app sign-in advertised. Follow the provider's docs to finish setup.";
    }
    return credentials
      ? `Connect on ${input.EnvironmentLabel} to load models.`
      : `Sign in on ${input.EnvironmentLabel}.`;
  };
  const label = () => {
    if (SignedIn) return "Change account";
    const retries = Auth?.phase === "failed" || Auth?.phase === "cancelled";
    if (credentials) return retries ? "Retry connection" : "Connect";
    return retries ? "Retry sign-in" : "Sign in";
  };
  return {
    Description: description(),
    Active,
    SignedIn,
    SignIn: Active || External || Provider.setup?.canAuthenticate === false ? null : label(),
    External,
    Discovering,
  };
}

/** The ChatGPT accounts this server has signed in before. */
export const savedAccounts = (auth: ProviderAuthState | null) =>
  (auth?.methods ?? []).filter((method) => method.id.startsWith(SAVED_ACCOUNT));

export const accountEmail = (auth: ProviderAuthState | null, methodId: string) =>
  auth?.methods?.find((method) => method.id === methodId)?.accountEmail ?? null;

export function codexRuntimeText(install: ProviderInstallState | null): string {
  if (install?.phase === "downloading") return downloading(install);
  if (install?.phase === "extracting") return "Installing Codex.";
  if (install?.phase === "verifying") return "Checking Codex.";
  if (install === null || install.installedVersion === null) {
    return install?.message ?? "T3 Code downloads and manages Codex for you.";
  }
  const from = install.source === "local" ? "Using your installed Codex" : "Managed by T3 Code";
  return `${from} · v${install.installedVersion}.`;
}

export type ISetupKind =
  /** Codex on an account T3 Code signs in and a runtime it downloads. */
  | "chatgpt"
  /** Installs the provider's CLI, then signs in. */
  | "install"
  | "account"
  /** Cursor's key takes the place of a sign-in. */
  | "cursorKey";

/** What setting this provider up on the page involves, or null when there's nothing to do here. */
export function setupKind(
  provider: IProvider | undefined,
  driver: string,
  config: unknown,
): ISetupKind | null {
  if (driver === "antigravity") return "install";
  if (driver === "codex" && configText(config, "setupMode") === "managed") return "chatgpt";
  if (provider?.setup?.canInstall === true) return "install";
  if (
    provider !== undefined &&
    (provider.setup?.canAuthenticate === true || (driver === "acpRegistry" && provider.installed))
  ) {
    return "account";
  }
  return driver === "cursor" && provider?.setup?.canAuthenticate === false ? "cursorKey" : null;
}

/** Follows usesChatGptSharing in packages/shared/src/usageLimits.ts. */
export const isConnected = (provider: IProvider | undefined) =>
  provider?.auth.status === "authenticated" && provider.auth.subscriptionSharing === true;
