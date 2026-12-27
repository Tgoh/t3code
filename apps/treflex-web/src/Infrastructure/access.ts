import type {
  AuthClientMetadata,
  AuthEnvironmentScope,
  AuthGrantScope,
  EnvironmentCloudLinkStateResult,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { IDiagnosticsRead } from "./diagnostics";
import type { IAnswer } from "./serverError";

export interface IPairingLink {
  Id: string;
  Label: string | null;
  Scopes: readonly AuthEnvironmentScope[];
  CreatedAt: string;
  ExpiresAt: string;
}

export interface IClientSession {
  Id: string;
  Subject: string;
  Scopes: readonly AuthEnvironmentScope[];
  Client: AuthClientMetadata;
  IssuedAt: string;
  LastConnectedAt: string | null;
  Connected: boolean;
  /** The session this browser is using. */
  Current: boolean;
}

/** A T3 Connect device waiting for approval. */
export interface IDeviceRequest {
  Id: string;
  Code: string;
  Client: AuthClientMetadata | null;
}

export interface IConnectDevice {
  Id: string;
  Code: string;
  Client: AuthClientMetadata | null;
  ApprovedAt: string;
}

export interface IAccess {
  Links: IPairingLink[];
  Clients: IClientSession[];
  Requests: IDeviceRequest[];
  /** Null from an older server, which can't hold devices for approval. */
  Devices: IConnectDevice[] | null;
}

export interface IAccessList {
  Data: IAccess | null;
  Error: string | null;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    accessList: {
      params: { EnvironmentId: string };
      value: IAccessList;
    };
    connectLink: {
      params: { EnvironmentId: string };
      value: IDiagnosticsRead<EnvironmentCloudLinkStateResult>;
      methods: { refresh(): void };
    };
  }
}

export type IAccessChange =
  | "revoke-link"
  | "revoke-client"
  | "approve-device"
  | "deny-device"
  | "revoke-device";

interface IChangeAccessEffect extends Effect {
  $Type: "changeAccess";
  EnvironmentId: string;
  Change: IAccessChange;
  Id: string;
}

export const changeAccessEffect = defineEffect<IChangeAccessEffect, void>("changeAccess");

interface IRevokeOthersEffect extends Effect {
  $Type: "revokeOthers";
  EnvironmentId: string;
}

/** Answers with how many clients lost their access. */
export const revokeOthersEffect = defineEffect<IRevokeOthersEffect, number>("revokeOthers");

export interface ICreatedLink {
  Id: string;
  /** The one-time code that signs a device in. The server never sends it again. */
  Credential: string;
}

interface ICreateLinkEffect extends Effect {
  $Type: "createPairingLink";
  EnvironmentId: string;
  Label: string;
  Scopes: readonly AuthGrantScope[];
}

export const createLinkEffect = defineEffect<ICreateLinkEffect, IAnswer<ICreatedLink>>(
  "createPairingLink",
  { redact: true },
);
