import {
  ClientCapabilities,
  Persistence,
  PlatformConnectionSource,
} from "@t3tools/client-runtime/platform";
import {
  Connection,
  Connectivity,
  CredentialStore,
  PrimaryConnectionRegistration,
  PrimaryConnectionTarget,
  ProfileStore,
  Wakeups,
} from "@t3tools/client-runtime/connection";
import { TokenStore } from "@t3tools/client-runtime/authorization";
import { fetchRemoteEnvironmentDescriptor } from "@t3tools/client-runtime/environment";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";

import { heldServerConfig, SERVER_CONFIG_OPT_INS } from "./serverConfigEvents";
import { shareResponses } from "./sharedFetch";

const httpBaseUrl = `${location.origin}/`;
const wsBaseUrl = httpBaseUrl.replace(/^http/, "ws");

// Startup reads the descriptor three times in a row: the environment info, the connection's
// registration, and its first connect. They share one request.
const DESCRIPTOR_HOLD_MS = 5_000;
const sharedFetch = shareResponses(
  (input, init) => globalThis.fetch(input, init),
  "/.well-known/t3/environment",
  DESCRIPTOR_HOLD_MS,
  () => performance.now(),
);

export const layerHttpClient = layerRemoteHttpClient(sharedFetch);

export const loadDescriptor = fetchRemoteEnvironmentDescriptor({ httpBaseUrl }).pipe(
  Effect.provide(layerHttpClient),
);

const loadRegistration = loadDescriptor.pipe(
  // oxlint-disable-next-line t3code/no-unbounded-retry -- the page waits for its own server to come up, however long that takes.
  Effect.retry(Schedule.spaced("3 seconds")),
  Effect.orDie,
  Effect.map(
    (descriptor) =>
      new PrimaryConnectionRegistration({
        target: new PrimaryConnectionTarget({
          environmentId: descriptor.environmentId,
          label: descriptor.label,
          httpBaseUrl,
          wsBaseUrl,
        }),
      }),
  ),
);

const layerPlatformSource = Layer.succeed(
  PlatformConnectionSource.PlatformConnectionSource,
  PlatformConnectionSource.PlatformConnectionSource.of({
    registrations: Stream.fromEffect(loadRegistration).pipe(
      Stream.map((registration) => [registration]),
    ),
  }),
);

const layerConnectivity = Connectivity.layer({
  status: Effect.sync(() => (navigator.onLine ? "online" : "offline")),
  changes: Stream.callback((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const online = () => Queue.offerUnsafe(queue, "online");
        const offline = () => Queue.offerUnsafe(queue, "offline");
        window.addEventListener("online", online);
        window.addEventListener("offline", offline);
        return { online, offline };
      }),
      ({ online, offline }) =>
        Effect.sync(() => {
          window.removeEventListener("online", online);
          window.removeEventListener("offline", offline);
        }),
    ).pipe(Effect.asVoid),
  ),
});

const layerWakeups = Wakeups.layer({
  changes: Stream.callback<"application-active">((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener = () => {
          if (document.visibilityState === "visible") {
            Queue.offerUnsafe(queue, "application-active");
          }
        };
        document.addEventListener("visibilitychange", listener);
        return listener;
      }),
      (listener) => Effect.sync(() => document.removeEventListener("visibilitychange", listener)),
    ).pipe(Effect.asVoid),
  ),
});

// One primary environment on a cookie session: nothing is persisted and the relay is never reached.
const layerUnused = Layer.mergeAll(
  Layer.succeed(Persistence.ConnectionTargetStore, {
    list: Effect.succeed([]),
    listDisabled: Effect.succeed([]),
    listRemoved: Effect.succeed([]),
    listPinned: Effect.succeed([]),
    listLastConnectedRoutes: Effect.succeed(new Map()),
  }),
  Layer.mock(Persistence.ConnectionRegistrationStore)({
    setLastConnectedRoute: () => Effect.void,
  }),
  // Git actions invalidate cached ref lists after they run, so these answer instead of defecting.
  // A connect loads the config to name it by `knownConfigDigest`; nothing here saves through it.
  Layer.mock(Persistence.EnvironmentCacheStore)({
    clear: () => Effect.void,
    clearVcsRefs: () => Effect.void,
    removeVcsRefs: () => Effect.void,
    loadServerConfig: (environmentId) =>
      Effect.sync(() => Option.fromNullishOr(heldServerConfig(environmentId))),
    saveServerConfig: () => Effect.void,
  }),
  Layer.mock(ProfileStore.ConnectionProfileStore)({}),
  Layer.mock(CredentialStore.ConnectionCredentialStore)({}),
  Layer.mock(TokenStore.RemoteDpopAccessTokenStore)({}),
  Layer.mock(ManagedRelay.ManagedRelayDpopSigner)({}),
  Layer.mock(ManagedRelay.ManagedRelayClient)({ relayUrl: "http://relay.invalid" }),
  Layer.mock(ClientCapabilities.SshEnvironmentGateway)({}),
  Layer.mock(ClientCapabilities.CloudSession)({ identity: Effect.succeedNone }),
  Layer.succeed(ClientCapabilities.RelayDeviceIdentity, { deviceId: Effect.succeedNone }),
  Layer.succeed(ClientCapabilities.PrimaryEnvironmentAuth, {
    bearerToken: Effect.succeedNone,
  }),
  Layer.succeed(ClientCapabilities.ClientPresentation, { metadata: { label: "Treflex" } }),
);

const layerConnection = Connection.layerWithOptions(SERVER_CONFIG_OPT_INS).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      layerPlatformSource,
      layerConnectivity,
      layerWakeups,
      layerUnused,
      layerHttpClient,
      Socket.layerWebSocketConstructorGlobal,
    ),
  ),
);

export const connectionRuntime = ManagedRuntime.make(layerConnection);
