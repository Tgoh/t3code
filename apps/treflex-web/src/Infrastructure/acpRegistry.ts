import type {
  AcpRegistryManagedBinaryUninstallResult,
  AcpRegistryPrepareResult,
  AcpRegistrySearchAgent,
} from "@t3tools/contracts";
import { defineEffect, type Effect } from "treflex";

import type { Wire } from "./wire";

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
