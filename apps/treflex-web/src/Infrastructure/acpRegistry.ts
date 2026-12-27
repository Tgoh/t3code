import type {
  AcpRegistryConfigurableProvider,
  AcpRegistryManagedBinaryUninstallResult,
  AcpRegistryPrepareResult,
  AcpRegistrySearchAgent,
  AcpRegistrySession,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { Wire } from "./wire";

export type IAcpSession = Wire<AcpRegistrySession>;
export type IAcpProvider = Wire<AcpRegistryConfigurableProvider>;

export type IRegistryAgent = Wire<AcpRegistrySearchAgent>;
export type IPreparedAgent = Wire<AcpRegistryPrepareResult>;

interface ISearchAcpRegistryEffect extends Effect {
  $Type: "searchAcpRegistry";
  EnvironmentId: string;
  /** Empty for every agent the registry has. */
  Query: string;
}

export const searchAcpRegistryEffect = defineEffect<ISearchAcpRegistryEffect, IRegistryAgent[]>(
  "searchAcpRegistry",
);

interface IPrepareAcpAgentEffect extends Effect {
  $Type: "prepareAcpAgent";
  EnvironmentId: string;
  AgentId: string;
}

/** Has the server download the agent, or check that its package runner can start it. */
export const prepareAcpAgentEffect = defineEffect<IPrepareAcpAgentEffect, IPreparedAgent>(
  "prepareAcpAgent",
);

interface IUninstallAcpAgentEffect extends Effect {
  $Type: "uninstallAcpAgent";
  EnvironmentId: string;
  AgentId: string;
}

/** Deletes what `prepareAcpAgent` downloaded, unless another instance still uses it. */
export const uninstallAcpAgentEffect = defineEffect<
  IUninstallAcpAgentEffect,
  Wire<AcpRegistryManagedBinaryUninstallResult>
>("uninstallAcpAgent");

/** An added agent, working in a project's folder. */
export interface IAcpAgentTarget {
  EnvironmentId: string;
  InstanceId: string;
  ProjectId: string;
}

export interface IAcpSessionPage {
  Sessions: IAcpSession[];
  /** Asks for the next page; null on the last one. */
  NextCursor: string | null;
}

export const acpSessionsEffect = defineEffect<
  Effect & IAcpAgentTarget & { $Type: "acpSessions"; Cursor: string | null },
  IAcpSessionPage
>("acpSessions");

export interface IAcpImport {
  /** The thread that holds the session, which it can do before its history is copied. */
  ThreadId: string | null;
  /** False for a session that already had its thread. */
  Imported: boolean;
  Error: string | null;
}

export const importAcpSessionEffect = defineEffect<
  Effect &
    IAcpAgentTarget & {
      $Type: "importAcpSession";
      SessionId: string;
      Title: string | null;
      UpdatedAt: string | null;
    },
  IAcpImport
>("importAcpSession");

export const deleteAcpSessionEffect = defineEffect<
  Effect & IAcpAgentTarget & { $Type: "deleteAcpSession"; SessionId: string },
  void
>("deleteAcpSession");

export const acpProvidersEffect = defineEffect<
  Effect & IAcpAgentTarget & { $Type: "acpProviders" },
  IAcpProvider[]
>("acpProviders");

export interface IAcpRouting {
  ApiType: string;
  BaseUrl: string;
  /** Can hold keys, and the server never sends them back. Null keeps the ones it has. */
  Headers: Record<string, string> | null;
}

/** Answers why the server refused it, or null. */
export const configureAcpProviderEffect = defineEffect<
  Effect &
    IAcpAgentTarget & {
      $Type: "configureAcpProvider";
      ProviderId: string;
      Routing: IAcpRouting;
    },
  string | null
>("configureAcpProvider", { redact: true });

export const disableAcpProviderEffect = defineEffect<
  Effect & IAcpAgentTarget & { $Type: "disableAcpProvider"; ProviderId: string },
  void
>("disableAcpProvider");

export const logOutAcpAgentEffect = defineEffect<
  Effect & { $Type: "logOutAcpAgent"; EnvironmentId: string; InstanceId: string },
  void
>("logOutAcpAgent");
