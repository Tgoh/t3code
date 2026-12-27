import type {
  DeviceConfigureInput,
  DeviceEasAccount,
  DeviceEasAccountInput,
  DeviceHostSummary,
  DeviceListInput,
  DeviceServiceState,
  DeviceSimlockIdentity,
  DeviceSimlockIdentityInput,
  SshDeviceHostConfig,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { IAnswer } from "./serverError";

export type IDeviceState = Pick<
  DeviceServiceState,
  | "hosts"
  | "hostStatus"
  | "hostStatuses"
  | "supportsHostRetry"
  | "supportsToolUpdate"
  | "supportsToolInspection"
  | "supportsEasHosts"
  | "supportsSimlockHosts"
>;

declare module "treflex" {
  interface ResourceTypeRegistry {
    deviceState: {
      params: { EnvironmentId: string };
      value: { Data: IDeviceState | null; Error: string | null };
    };
  }
}

interface IConfigureDevicesEffect extends Effect {
  $Type: "configureDevices";
  EnvironmentId: string;
  Input: DeviceConfigureInput;
}

export const configureDevicesEffect = defineEffect<IConfigureDevicesEffect, void>(
  "configureDevices",
);

interface IListDevicesEffect extends Effect {
  $Type: "listDevices";
  EnvironmentId: string;
  Input: DeviceListInput;
}

/** Has the server look at its device hosts again. What it finds arrives with the live state. */
export const listDevicesEffect = defineEffect<IListDevicesEffect, void>("listDevices");

interface ITestDeviceHostEffect extends Effect {
  $Type: "testDeviceHost";
  EnvironmentId: string;
  Host: SshDeviceHostConfig;
}

export const testDeviceHostEffect = defineEffect<ITestDeviceHostEffect, DeviceHostSummary>(
  "testDeviceHost",
);

interface IExpoAccountEffect extends Effect {
  $Type: "expoAccount";
  EnvironmentId: string;
  Input: DeviceEasAccountInput;
}

export const expoAccountEffect = defineEffect<IExpoAccountEffect, IAnswer<DeviceEasAccount>>(
  "expoAccount",
  { redact: true },
);

interface ISimlockIdentityEffect extends Effect {
  $Type: "simlockIdentity";
  EnvironmentId: string;
  Input: DeviceSimlockIdentityInput;
}

export const simlockIdentityEffect = defineEffect<
  ISimlockIdentityEffect,
  IAnswer<DeviceSimlockIdentity>
>("simlockIdentity", { redact: true });
