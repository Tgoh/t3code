// oxlint-disable-next-line t3code/no-rpc-permission-bypass -- this client has no atom command boundary (issues.md, "the command path assumes atoms"); the server authorizes each command
import { requestGuarded, RpcPermissionGuard, subscribe } from "@t3tools/client-runtime/rpc";
import { type DeviceServiceState, ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { implementation, type ResourceImplementation } from "treflex";

import { inEnvironment } from "./commandsImpl";
import {
  configureDevicesEffect,
  deviceActionEffect,
  deviceDetailEffect,
  expoAccountEffect,
  type IDeviceState,
  listDevicesEffect,
  openDeviceEffect,
  powerOffDeviceEffect,
  shutDownDeviceEffect,
  simlockIdentityEffect,
  testDeviceHostEffect,
} from "./devices";
import { failureText, followLive } from "./followItems";
import { answerOf } from "./serverError";

const allowAll = { authorize: () => Effect.void };

const stateOf = (state: DeviceServiceState): IDeviceState => ({
  hosts: state.hosts,
  hostStatus: state.hostStatus,
  hostStatuses: state.hostStatuses,
  supportsHostRetry: state.supportsHostRetry === true,
  supportsToolUpdate: state.supportsToolUpdate === true,
  supportsToolInspection: state.supportsToolInspection === true,
  supportsEasHosts: state.supportsEasHosts === true,
  supportsSimlockHosts: state.supportsSimlockHosts === true,
});

export const deviceState: ResourceImplementation<"deviceState"> = (params, r) => {
  r.expose({ Data: null, Error: null });
  return followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.subscribeDeviceState,
      {},
      {
        onExpectedFailure: (cause) =>
          Effect.sync(() => r.expose({ Data: null, Error: failureText(cause) })),
      },
    ),
    (state) => Effect.sync(() => r.expose({ Data: stateOf(state), Error: null })),
  );
};

export const deviceHub: ResourceImplementation<"deviceHub"> = (params, r) =>
  followLive(
    r,
    params.EnvironmentId,
    subscribe(
      WS_METHODS.subscribeDeviceState,
      {},
      {
        onExpectedFailure: (cause) =>
          Effect.promise(() => r.emit({ State: null, Error: failureText(cause) })),
      },
    ),
    (state) => Effect.promise(() => r.emit({ State: state, Error: null })),
  );

export const deviceImplementations = [
  implementation(openDeviceEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.deviceOpen, {
        ...input.Input,
        threadId: ThreadId.make(input.ThreadId),
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    ),
  ),
  implementation(powerOffDeviceEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.deviceClose, {
        threadId: ThreadId.make(input.ThreadId),
        hostId: input.HostId,
        deviceId: input.DeviceId,
        shutdown: true,
      }).pipe(Effect.provideService(RpcPermissionGuard, allowAll)),
    );
  }),
  implementation(shutDownDeviceEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.deviceShutdown, input.Input).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(deviceDetailEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.deviceDetail, input.Input).pipe(
          Effect.provideService(RpcPermissionGuard, allowAll),
        ),
      ),
    ),
  ),
  implementation(deviceActionEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.deviceAction, input.Input).pipe(
          Effect.provideService(RpcPermissionGuard, allowAll),
        ),
      ),
    ),
  ),
  implementation(configureDevicesEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.deviceConfigure, input.Input).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(listDevicesEffect, async (input) => {
    await inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.deviceList, input.Input).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    );
  }),
  implementation(testDeviceHostEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      requestGuarded(WS_METHODS.deviceTestHost, input.Host).pipe(
        Effect.provideService(RpcPermissionGuard, allowAll),
      ),
    ),
  ),
  implementation(expoAccountEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.deviceEasAccount, input.Input).pipe(
          Effect.provideService(RpcPermissionGuard, allowAll),
        ),
      ),
    ),
  ),
  implementation(simlockIdentityEffect, (input) =>
    answerOf(
      inEnvironment(
        input.EnvironmentId,
        requestGuarded(WS_METHODS.deviceSimlockIdentity, input.Input).pipe(
          Effect.provideService(RpcPermissionGuard, allowAll),
        ),
      ),
    ),
  ),
];
