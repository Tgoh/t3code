import type {
  DeviceActionInput,
  DeviceConfigureInput,
  DeviceDetail,
  DeviceDetailInput,
  DeviceEasAccount,
  DeviceEasAccountInput,
  DeviceHostSummary,
  DeviceListInput,
  DeviceOpenInput,
  DeviceServiceState,
  DeviceSession,
  DeviceShutdownInput,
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
    /** The same state whole, as it changes, or why it can't be read. */
    deviceHub: {
      params: { EnvironmentId: string };
      message: { State: DeviceServiceState; Error: null } | { State: null; Error: string };
    };
  }
}

interface IOpenDeviceEffect extends Effect {
  $Type: "openDevice";
  EnvironmentId: string;
  Input: Omit<DeviceOpenInput, "threadId">;
  ThreadId: string;
}

/** Starts the device if it's stopped, which can take a minute, and gives it to the thread. */
export const openDeviceEffect = defineEffect<IOpenDeviceEffect, DeviceSession>("openDevice");

interface IPowerOffDeviceEffect extends Effect {
  $Type: "powerOffDevice";
  EnvironmentId: string;
  ThreadId: string;
  HostId: string;
  DeviceId: string;
}

/** Ends the thread's use of a device and turns the device off. */
export const powerOffDeviceEffect = defineEffect<IPowerOffDeviceEffect, void>("powerOffDevice");

interface IShutDownDeviceEffect extends Effect {
  $Type: "shutDownDevice";
  EnvironmentId: string;
  Input: DeviceShutdownInput;
}

/** Turns a device off for every thread that uses it. */
export const shutDownDeviceEffect = defineEffect<IShutDownDeviceEffect, void>("shutDownDevice");

interface IDeviceDetailEffect extends Effect {
  $Type: "deviceDetail";
  EnvironmentId: string;
  Input: DeviceDetailInput;
}

export const deviceDetailEffect = defineEffect<IDeviceDetailEffect, IAnswer<DeviceDetail>>(
  "deviceDetail",
);

interface IDeviceActionEffect extends Effect {
  $Type: "deviceAction";
  EnvironmentId: string;
  Input: DeviceActionInput;
}

/** Changes a device's settings or apps, and answers with its settings after. */
export const deviceActionEffect = defineEffect<IDeviceActionEffect, IAnswer<DeviceDetail>>(
  "deviceAction",
  { redact: true },
);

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
