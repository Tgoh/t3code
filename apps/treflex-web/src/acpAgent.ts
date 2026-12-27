import type { IWireServerConfig } from "./Infrastructure/settings";

export type IServerProvider = IWireServerConfig["providers"][number];

/** An agent that signs in here signs out here too, in its setup. */
export const canLogOutAcpAgent = (provider: IServerProvider): boolean =>
  provider.auth.canLogout === true && provider.setup?.canAuthenticate !== true;

export const managesAcpAgent = (provider: IServerProvider): boolean =>
  provider.driver === "acpRegistry" &&
  (provider.nativeSessions?.canList === true ||
    provider.configurableProviders === true ||
    canLogOutAcpAgent(provider));

/**
 * Until a check of an agent ends, the server's placeholder for it says it can do nothing, also
 * during the check that follows every save here. Only a finished check gives `nativeSessions`.
 */
export const isCheckingAcpAgent = (provider: IServerProvider): boolean =>
  provider.driver === "acpRegistry" &&
  provider.enabled &&
  provider.status === "ready" &&
  provider.nativeSessions === undefined;

export type IParsedHeaders =
  | { Headers: Record<string, string> | null; Error: null }
  | { Headers: null; Error: string };

const refused = (error: string): IParsedHeaders => ({ Headers: null, Error: error });

// The limits of AcpRegistrySetProviderInput in packages/contracts/src/acpRegistry.ts.
const NAME_MAX = 128;
const VALUE_MAX = 8_192;

/**
 * Reads the headers a user typed. Its errors never quote them: `JSON.parse`'s own message can hold
 * part of a key, and so can the contract's.
 */
export function parseHeaders(text: string): IParsedHeaders {
  if (text.trim() === "") return { Headers: null, Error: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return refused("Headers must be valid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return refused("Headers must be a JSON object with string values.");
  }
  const entries = Object.entries(parsed);
  if (!entries.every(([, value]) => typeof value === "string")) {
    return refused("Headers must be a JSON object with string values.");
  }
  if (entries.some(([name]) => name.trim() === "" || name.trim().length > NAME_MAX)) {
    return refused(`Each header needs a name of up to ${NAME_MAX} characters.`);
  }
  if (entries.some(([, value]) => value.length > VALUE_MAX)) {
    return refused(`A header's value can have up to ${VALUE_MAX} characters.`);
  }
  return {
    Headers: Object.fromEntries(entries.map(([name, value]) => [name.trim(), value as string])),
    Error: null,
  };
}
