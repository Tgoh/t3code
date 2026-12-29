// Follows canShareWithGuestAtom in apps/web/src/components/chat/guestShareAvailability.ts.
import { canShareWithGuest } from "@t3tools/client-runtime/state/guest-share";
import { clientRpcRequiredScopes, sessionGrantsScope, WS_METHODS } from "@t3tools/contracts";
import { action, type OpenGenerator, open } from "treflex";

import type { IEnvironment } from "./Environment";
import { createGuestLinkEffect } from "./Infrastructure/commandEffects";
import type { IAnswer } from "./Infrastructure/serverError";

/** Whether a new link can be made here. A share left from before stays in its thread either way. */
export const offersGuestLink = (environment: IEnvironment) =>
  canShareWithGuest(
    clientRpcRequiredScopes(WS_METHODS.guestShareCreate, undefined).every((scope) =>
      sessionGrantsScope(environment.Session, scope),
    ),
    (environment.Replica.Config ?? undefined) as Parameters<typeof canShareWithGuest>[1],
  );

/** Answers with the link, which lets a stranger into the thread, so it must never enter state. */
export const createGuestLink = action(
  function* createGuestLink(draft: IEnvironment, threadId: string): OpenGenerator<IAnswer<string>> {
    return yield* open(
      createGuestLinkEffect({ EnvironmentId: draft.EnvironmentId, ThreadId: threadId }),
    );
  },
  { redactArgs: true },
);

export const GUEST_SHARE_EVENT = "treflex:share-with-guest";

export const openGuestShare = (threadId: string) =>
  window.dispatchEvent(new CustomEvent(GUEST_SHARE_EVENT, { detail: threadId }));
