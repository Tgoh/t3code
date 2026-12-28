import { subscribe } from "@t3tools/client-runtime/rpc";
import { type ServerConfig, type ServerConfigStreamEvent, WS_METHODS } from "@t3tools/contracts";

/**
 * Follows WEB_SERVER_CONFIG_SUBSCRIPTION_OPTIONS in apps/web/src/connection/runtime.ts, for the
 * features this client has. The session expands what these compact before the stream sees it.
 * Also the session's own config stream input, so `serverConfigEvents` shares its subscription.
 */
export const SERVER_CONFIG_OPT_INS = {
  keybindingsOverridesOnly: true,
  sparseSettings: true,
  usageLimitSources: true,
  hostPressure: true,
  environmentThemes: true,
  providerStatusDeltas: true,
  modelCapabilityProfiles: true,
} as const;

// Not `currentSession().subscribeServerConfig()`: a session the supervisor replaces never ends
// its config stream.
export const serverConfigEvents = subscribe(
  WS_METHODS.subscribeServerConfig,
  SERVER_CONFIG_OPT_INS,
);

const held = new Map<string, ServerConfig>();

/**
 * The config each environment's stream last delivered, which the session's next connect names by
 * `knownConfigDigest`. A field it misses only costs a full snapshot, since the server compares.
 */
export const heldServerConfig = (environmentId: string): ServerConfig | undefined =>
  held.get(environmentId);

export function holdServerConfigEvent(environmentId: string, event: ServerConfigStreamEvent): void {
  if (event.type === "snapshot") {
    held.set(environmentId, event.config);
    return;
  }
  const config = held.get(environmentId);
  if (config === undefined) return;
  switch (event.type) {
    case "settingsUpdated":
      held.set(environmentId, { ...config, settings: event.payload.settings });
      return;
    case "providerStatuses":
      held.set(environmentId, { ...config, providers: event.payload.providers });
      return;
    case "keybindingsUpdated":
      held.set(environmentId, {
        ...config,
        keybindings: event.payload.keybindings,
        issues: event.payload.issues,
      });
      return;
  }
}
