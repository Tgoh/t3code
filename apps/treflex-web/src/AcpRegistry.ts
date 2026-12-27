// Follows useAcpRegistrySearch in apps/web/src/components/settings/AcpRegistrySearchStep.tsx.
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH } from "@t3tools/contracts";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import {
  type IRegistryAgent,
  prepareAcpAgentEffect,
  searchAcpRegistryEffect,
} from "./Infrastructure/acpRegistry";
import { delay } from "./Infrastructure/delay";
import { ServerError } from "./Infrastructure/serverError";

const DEBOUNCE_MS = 300;

/** The open Add provider dialog's search, which goes when the dialog closes. */
export interface IAcpRegistry extends Entity<IAcpRegistry> {
  EnvironmentId: string;
  /** Null until the first search answers. */
  Agents: IRegistryAgent[] | null;
  Error: string | null;
  Preparing: string | null;
}

export const getDefaultAcpRegistry = (environmentId: string): Omit<IAcpRegistry, "$Id"> => ({
  EnvironmentId: environmentId,
  Agents: null,
  Error: null,
  Preparing: null,
});

const OWN_DRIVER_AGENTS = new Set(
  providerClients.definitions.flatMap((definition) => definition.acpRegistryAgentIds ?? []),
);

export const searchAcpRegistry = action(
  function* searchAcpRegistry(draft: IAcpRegistry, query: string, typing: boolean): OpenGenerator {
    draft.Error = null;
    if (typing) yield* open(delay(DEBOUNCE_MS));
    const [failure, agents] = yield* attempt(
      open(
        searchAcpRegistryEffect({
          EnvironmentId: draft.EnvironmentId,
          Query: query.trim().slice(0, ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH).trim(),
        }),
      ),
      ServerError,
    );
    if (failure) draft.Error = failure.message;
    else draft.Agents = agents.filter((agent) => !OWN_DRIVER_AGENTS.has(agent.id));
  },
  { whileRunning: "restart" },
);

/** Gets an agent ready to run on the server, and answers with it as it was prepared, or null. */
export const prepareAcpAgent = action(
  function* prepareAcpAgent(
    draft: IAcpRegistry,
    agent: IRegistryAgent,
  ): OpenGenerator<IRegistryAgent | null> {
    draft.Error = null;
    draft.Preparing = agent.id;
    const [failure, prepared] = yield* attempt(
      open(prepareAcpAgentEffect({ EnvironmentId: draft.EnvironmentId, AgentId: agent.id })),
      ServerError,
    );
    draft.Preparing = null;
    if (failure) {
      draft.Error = failure.message;
      return null;
    }
    return {
      ...agent,
      id: prepared.agentId,
      version: prepared.version,
      distribution: prepared.distribution,
    };
  },
  { whileRunning: "ignore" },
);

export default createProvider<IAcpRegistry>("AcpRegistry", { component: true });
