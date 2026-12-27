import { request } from "@t3tools/client-runtime/rpc";
import { ACP_REGISTRY_MAX_AGENTS, WS_METHODS } from "@t3tools/contracts";
import { implementation } from "treflex";

import {
  type IRegistryAgent,
  prepareAcpAgentEffect,
  searchAcpRegistryEffect,
  uninstallAcpAgentEffect,
} from "./acpRegistry";
import { inEnvironment } from "./commandsImpl";

export const acpRegistryImplementations = [
  implementation(searchAcpRegistryEffect, async (input, action) => {
    const { agents } = await inEnvironment(
      input.EnvironmentId,
      request(
        WS_METHODS.serverSearchAcpRegistry,
        input.Query === "" ? { query: "", limit: ACP_REGISTRY_MAX_AGENTS } : { query: input.Query },
      ),
      action?.signal,
    );
    return agents as unknown as IRegistryAgent[];
  }),
  implementation(prepareAcpAgentEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.serverPrepareAcpRegistryAgent, { agentId: input.AgentId }),
    ),
  ),
  implementation(uninstallAcpAgentEffect, (input) =>
    inEnvironment(
      input.EnvironmentId,
      request(WS_METHODS.serverUninstallAcpRegistryManagedBinary, { agentId: input.AgentId }),
    ),
  ),
];
