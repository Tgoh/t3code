import type { AuthGrantScope } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  open,
  type OpenGenerator,
  openResource,
} from "treflex";
import { createProvider } from "treflex-solid";

import {
  changeAccessEffect,
  createLinkEffect,
  type IAccessChange,
  type ICreatedLink,
  revokeOthersEffect,
} from "./Infrastructure/access";
import { type IAnswer, ServerError } from "./Infrastructure/serverError";
import { toast, toastFailure } from "./Infrastructure/toasts";

declare module "treflex" {
  interface ResourceRegistry {
    "Access/List": { type: "accessList" };
    "Access/Connect": { type: "connectLink" };
  }
}

/** The Sharing & access page's live reads, which close with it. */
export interface IAccessPage extends Entity<IAccessPage> {
  EnvironmentId: string;
  /** The links, clients and devices a change is on its way for. */
  Changing: string[];
}

export function getDefaultAccessPage(environmentId: string): Omit<IAccessPage, "$Id"> {
  return { EnvironmentId: environmentId, Changing: [] };
}

/** Opens the reads this session may make: the server refuses the others. */
export const openAccess = action(function* openAccess(
  draft: IAccessPage,
  may: { ReadAccess: boolean; ReadRelay: boolean },
): ActionGenerator {
  const params = { EnvironmentId: draft.EnvironmentId };
  if (may.ReadAccess) yield* openResource(draft, "Access/List", { type: "accessList", params });
  if (may.ReadRelay) yield* openResource(draft, "Access/Connect", { type: "connectLink", params });
});

const FAILED: Record<IAccessChange, string> = {
  "revoke-link": "Could not revoke pairing link",
  "revoke-client": "Could not revoke client access",
  "approve-device": "Could not approve the device",
  "deny-device": "Could not deny the device",
  "revoke-device": "Could not revoke the device",
};

export const changeAccess = action(function* changeAccess(
  draft: IAccessPage,
  change: IAccessChange,
  id: string,
): OpenGenerator {
  if (draft.Changing.includes(id)) return;
  draft.Changing.push(id);
  const [failure] = yield* attempt(
    open(changeAccessEffect({ EnvironmentId: draft.EnvironmentId, Change: change, Id: id })),
    ServerError,
  );
  draft.Changing = draft.Changing.filter((held) => held !== id);
  if (failure) yield* toastFailure(FAILED[change], failure);
});

// Follows handleRevokeOtherDesktopClients in apps/web/src/components/settings/ConnectionsSettings.tsx.
export const revokeOthers = action(
  function* revokeOthers(draft: IAccessPage): OpenGenerator {
    const [failure, count] = yield* attempt(
      open(revokeOthersEffect({ EnvironmentId: draft.EnvironmentId })),
      ServerError,
    );
    if (failure) {
      yield* toastFailure("Could not revoke other clients", failure);
      return;
    }
    yield* toast({
      Kind: "success",
      Title: count === 1 ? "Revoked 1 other client" : `Revoked ${count} clients`,
      Description: "Other paired clients will need a new pairing link before reconnecting.",
    });
  },
  { whileRunning: "ignore" },
);

/** Makes a one-time pairing link. The code in its answer is held only by the view that asked. */
export const createPairingLink = action(function* createPairingLink(
  draft: IAccessPage,
  label: string,
  scopes: readonly AuthGrantScope[],
): OpenGenerator<IAnswer<ICreatedLink>> {
  return yield* open(
    createLinkEffect({ EnvironmentId: draft.EnvironmentId, Label: label, Scopes: scopes }),
  );
});

export default createProvider<IAccessPage>("AccessPage");
