// Follows InstanceSessionManagement in apps/web/src/components/settings/AcpSessionManagementSection.tsx.
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import {
  acpProvidersEffect,
  acpSessionsEffect,
  configureAcpProviderEffect,
  deleteAcpSessionEffect,
  disableAcpProviderEffect,
  type IAcpProvider,
  type IAcpRouting,
  type IAcpSession,
  importAcpSessionEffect,
  logOutAcpAgentEffect,
} from "./Infrastructure/acpRegistry";
import { ServerError, serverFailure } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";

interface IAcpProjectData {
  Sessions: IAcpSession[];
  NextCursor: string | null;
  Providers: IAcpProvider[];
}

/** What an ACP agent answers about itself, while its settings show. */
export interface IAcpAgentData extends Entity<IAcpAgentData> {
  EnvironmentId: string;
  InstanceId: string;
  /** By project, as the agent answers for the folder it's started in. */
  Projects: Record<string, IAcpProjectData>;
  /** The session or provider that's being changed. */
  Changing: string | null;
}

export const getDefaultAcpAgentData = (
  environmentId: string,
  instanceId: string,
): Omit<IAcpAgentData, "$Id"> => ({
  EnvironmentId: environmentId,
  InstanceId: instanceId,
  Projects: {},
  Changing: null,
});

const targetOf = (draft: IAcpAgentData, projectId: string) => ({
  EnvironmentId: draft.EnvironmentId,
  InstanceId: draft.InstanceId,
  ProjectId: projectId,
});

function heldFor(draft: IAcpAgentData, projectId: string): IAcpProjectData {
  draft.Projects[projectId] ??= { Sessions: [], NextCursor: null, Providers: [] };
  // Read back, as the object just assigned is frozen and only the draft's own copy can change.
  return draft.Projects[projectId];
}

/** Lists from the start, or adds the next page. */
export const listAcpSessions = action(
  function* listAcpSessions(
    draft: IAcpAgentData,
    projectId: string,
    cursor: string | null,
  ): OpenGenerator {
    const [failure, page] = yield* attempt(
      open(acpSessionsEffect({ ...targetOf(draft, projectId), Cursor: cursor })),
      ServerError,
    );
    if (failure) {
      yield* toastFailure("Could not list ACP sessions", failure);
      return;
    }
    const held = heldFor(draft, projectId);
    held.Sessions = cursor === null ? page.Sessions : [...held.Sessions, ...page.Sessions];
    held.NextCursor = page.NextCursor;
  },
  { whileRunning: "ignore" },
);

export const importAcpSession = action(
  function* importAcpSession(
    draft: IAcpAgentData,
    projectId: string,
    session: IAcpSession,
  ): OpenGenerator {
    draft.Changing = session.sessionId;
    const { ThreadId, Imported, Error } = yield* open(
      importAcpSessionEffect({
        ...targetOf(draft, projectId),
        SessionId: session.sessionId,
        Title: session.title,
        UpdatedAt: session.updatedAt,
      }),
    );
    draft.Changing = null;
    if (ThreadId !== null) {
      for (const held of heldFor(draft, projectId).Sessions) {
        if (held.sessionId !== session.sessionId) continue;
        held.importedThreadId = ThreadId as NonNullable<IAcpSession["importedThreadId"]>;
        held.nativeHistoryPending = Error !== null;
      }
    }
    if (Error !== null) yield* toastFailure("Could not import ACP session", serverFailure(Error));
    else {
      yield* toast({
        Kind: "success",
        Title: Imported ? "ACP session imported" : "ACP session already imported",
      });
    }
  },
  { whileRunning: "ignore" },
);

export const deleteAcpSession = action(
  function* deleteAcpSession(
    draft: IAcpAgentData,
    projectId: string,
    sessionId: string,
  ): OpenGenerator {
    draft.Changing = sessionId;
    const [failure] = yield* attempt(
      open(deleteAcpSessionEffect({ ...targetOf(draft, projectId), SessionId: sessionId })),
      ServerError,
    );
    draft.Changing = null;
    if (failure) {
      yield* toastFailure("Could not delete ACP session", failure);
      return;
    }
    const held = heldFor(draft, projectId);
    held.Sessions = held.Sessions.filter((session) => session.sessionId !== sessionId);
  },
  { whileRunning: "ignore" },
);

// The server refuses to list during the check it starts after a change, so the change is noted here.
function noteRouting(
  draft: IAcpAgentData,
  projectId: string,
  providerId: string,
  current: IAcpProvider["current"],
): void {
  for (const provider of heldFor(draft, projectId).Providers) {
    if (provider.providerId === providerId) provider.current = current;
  }
}

export const listAcpProviders = action(
  function* listAcpProviders(draft: IAcpAgentData, projectId: string): OpenGenerator<boolean> {
    const [failure, providers] = yield* attempt(
      open(acpProvidersEffect(targetOf(draft, projectId))),
      ServerError,
    );
    if (failure) yield* toastFailure("Could not list ACP providers", failure);
    else heldFor(draft, projectId).Providers = providers;
    return !failure;
  },
  { whileRunning: "ignore" },
);

/** Answers whether the server took it. */
export const configureAcpProvider = action(
  function* configureAcpProvider(
    draft: IAcpAgentData,
    projectId: string,
    providerId: string,
    routing: IAcpRouting,
  ): OpenGenerator<boolean> {
    draft.Changing = providerId;
    const refusal = yield* open(
      configureAcpProviderEffect({
        ...targetOf(draft, projectId),
        ProviderId: providerId,
        Routing: routing,
      }),
    );
    if (refusal === null) {
      noteRouting(draft, projectId, providerId, {
        apiType: routing.ApiType,
        baseUrl: routing.BaseUrl,
      });
    } else yield* toastFailure("Could not configure ACP provider", serverFailure(refusal));
    draft.Changing = null;
    return refusal === null;
  },
  { whileRunning: "ignore", redactArgs: true },
);

/** Answers whether the server took it. */
export const disableAcpProvider = action(
  function* disableAcpProvider(
    draft: IAcpAgentData,
    projectId: string,
    providerId: string,
  ): OpenGenerator<boolean> {
    draft.Changing = providerId;
    const [failure] = yield* attempt(
      open(disableAcpProviderEffect({ ...targetOf(draft, projectId), ProviderId: providerId })),
      ServerError,
    );
    if (failure) yield* toastFailure("Could not disable ACP provider", failure);
    else noteRouting(draft, projectId, providerId, null);
    draft.Changing = null;
    return !failure;
  },
  { whileRunning: "ignore" },
);

export const logOutAcpAgent = action(
  function* logOutAcpAgent(draft: IAcpAgentData): OpenGenerator {
    const [failure] = yield* attempt(
      open(
        logOutAcpAgentEffect({
          EnvironmentId: draft.EnvironmentId,
          InstanceId: draft.InstanceId,
        }),
      ),
      ServerError,
    );
    if (failure) {
      yield* toastFailure("Could not log out of ACP agent", failure);
      return;
    }
    for (const held of Object.values(draft.Projects)) {
      held.Sessions = [];
      held.NextCursor = null;
    }
  },
  { whileRunning: "ignore" },
);

export const AcpAgentWork = [
  listAcpSessions,
  importAcpSession,
  deleteAcpSession,
  listAcpProviders,
  configureAcpProvider,
  disableAcpProvider,
];

export default createProvider<IAcpAgentData>("AcpAgentData", { component: true });
