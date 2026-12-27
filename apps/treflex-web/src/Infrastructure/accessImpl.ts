import { subscribe } from "@t3tools/client-runtime/rpc";
import {
  applyAuthAccessStreamEvent,
  EMPTY_AUTH_ACCESS_SNAPSHOT,
} from "@t3tools/client-runtime/state/auth";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import {
  type AuthAccessSnapshot,
  type AuthAccessStreamEvent,
  AuthSessionId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { implementation, type ResourceImplementation } from "treflex";

import {
  changeAccessEffect,
  createLinkEffect,
  type IAccess,
  type IAccessChange,
  revokeOthersEffect,
} from "./access";
import { inEnvironment } from "./commandsImpl";
import { layerHttpClient } from "./connection";
import { followRead } from "./diagnosticsImpl";
import { failureText, followLive } from "./followItems";
import { answerOf } from "./serverError";

// Follows toDesktopPairingLinkRecord and toDesktopClientSessionRecord in
// apps/web/src/components/settings/ConnectionsSettings.logic.ts.
export function accessOf(snapshot: AuthAccessSnapshot): IAccess {
  return {
    Links: snapshot.pairingLinks
      .filter((link) => link.connectDeviceRequest === undefined)
      .map((link) => ({
        Id: link.id,
        Label: link.label ?? null,
        Scopes: link.permissions ?? link.scopes,
        CreatedAt: DateTime.formatIso(link.createdAt),
        ExpiresAt: DateTime.formatIso(link.expiresAt),
      })),
    Clients: snapshot.clientSessions.map((session) => ({
      Id: session.sessionId,
      Subject: session.subject,
      Scopes: session.permissions ?? session.scopes,
      Client: session.client,
      IssuedAt: DateTime.formatIso(session.issuedAt),
      LastConnectedAt:
        session.lastConnectedAt === null ? null : DateTime.formatIso(session.lastConnectedAt),
      Connected: session.connected,
      Current: session.current,
    })),
    Requests: snapshot.pairingLinks.flatMap(({ id, connectDeviceRequest: request }) =>
      request === undefined
        ? []
        : [{ Id: id, Code: request.verificationCode, Client: request.client ?? null }],
    ),
    Devices:
      snapshot.connectDevices?.map((device) => ({
        Id: device.proofKeyThumbprint,
        Code: device.verificationCode,
        Client: device.client ?? null,
        ApprovedAt: DateTime.formatIso(device.approvedAt),
      })) ?? null,
  };
}

const step = (held: AuthAccessSnapshot, event: AuthAccessStreamEvent) => {
  const next = applyAuthAccessStreamEvent(held, event);
  return [next, [next]] as const;
};

export const accessList: ResourceImplementation<"accessList"> = (params, r) => {
  r.expose({ Data: null, Error: null });
  return followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.subscribeAuthAccess,
      {},
      {
        onExpectedFailure: (cause) =>
          Effect.sync(() => r.expose({ Data: null, Error: failureText(cause) })),
      },
    ).pipe(Stream.mapAccum(() => EMPTY_AUTH_ACCESS_SNAPSHOT, step)),
    (snapshot) => Effect.sync(() => r.expose({ Data: accessOf(snapshot), Error: null })),
  );
};

export const connectLink: ResourceImplementation<"connectLink"> = (params, r) =>
  followRead(
    r,
    params.EnvironmentId,
    () =>
      executeConnectedEnvironmentHttpRequest({
        group: "connect",
        method: "GET",
        url: (urls) => urls.linkState(),
        timeoutMs: 60_000,
        request: ({ client, headers }) => client.linkState({ headers }),
      }).pipe(Effect.provide(layerHttpClient)),
    "30 seconds",
  );

// The auth endpoints' part of createAuthEnvironmentAtoms, which only makes atoms.
const TIMEOUT_MS = 8_000;

function changeRequest(change: IAccessChange, id: string) {
  const shared = { group: "auth", method: "POST", timeoutMs: TIMEOUT_MS } as const;
  switch (change) {
    case "revoke-link":
    case "deny-device":
      return Effect.asVoid(
        executeConnectedEnvironmentHttpRequest({
          ...shared,
          url: (urls) => urls.revokePairingLink(),
          request: ({ client, headers }) => client.revokePairingLink({ headers, payload: { id } }),
        }),
      );
    case "revoke-client":
      return Effect.asVoid(
        executeConnectedEnvironmentHttpRequest({
          ...shared,
          url: (urls) => urls.revokeClient(),
          request: ({ client, headers }) =>
            client.revokeClient({ headers, payload: { sessionId: AuthSessionId.make(id) } }),
        }),
      );
    case "approve-device":
      return Effect.asVoid(
        executeConnectedEnvironmentHttpRequest({
          ...shared,
          url: (urls) => urls.approveConnectDevice(),
          request: ({ client, headers }) =>
            client.approveConnectDevice({ headers, payload: { pairingLinkId: id } }),
        }),
      );
    case "revoke-device":
      return Effect.asVoid(
        executeConnectedEnvironmentHttpRequest({
          ...shared,
          url: (urls) => urls.revokeConnectDevice(),
          request: ({ client, headers }) =>
            client.revokeConnectDevice({ headers, payload: { proofKeyThumbprint: id } }),
        }),
      );
  }
}

export const accessImplementations = [
  implementation(changeAccessEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      changeRequest(input.Change, input.Id).pipe(Effect.provide(layerHttpClient)),
    );
  }),
  implementation(revokeOthersEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      executeConnectedEnvironmentHttpRequest({
        group: "auth",
        method: "POST",
        url: (urls) => urls.revokeOtherClients(),
        timeoutMs: TIMEOUT_MS,
        request: ({ client, headers }) => client.revokeOtherClients({ headers }),
      }).pipe(
        Effect.map((result) => result.revokedCount),
        Effect.provide(layerHttpClient),
      ),
    ),
  ),
  implementation(createLinkEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        executeConnectedEnvironmentHttpRequest({
          group: "auth",
          method: "POST",
          url: (urls) => urls.pairingCredential(),
          timeoutMs: TIMEOUT_MS,
          request: ({ client, headers }) =>
            client.pairingCredential({
              headers,
              payload: {
                ...(input.Label === "" ? {} : { label: input.Label }),
                scopes: input.Scopes,
              },
            }),
        }).pipe(
          Effect.map((created) => ({ Id: created.id, Credential: created.credential })),
          Effect.provide(layerHttpClient),
        ),
      ),
    ),
  ),
];
