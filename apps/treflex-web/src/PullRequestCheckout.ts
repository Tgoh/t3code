import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider } from "treflex-solid";

import { delay } from "./Infrastructure/delay";
import { ServerError } from "./Infrastructure/serverError";
import {
  type IResolvedPullRequest,
  resolvePullRequestEffect,
} from "./Infrastructure/sourceControlEffects";

const TYPING_MS = 450;

/** What the open checkout dialog has looked up, which goes when it closes. */
export interface IPullRequestLookup extends Entity<IPullRequestLookup> {
  EnvironmentId: string;
  Cwd: string;
  Reference: string | null;
  PullRequest: IResolvedPullRequest | null;
  Error: string | null;
}

export function getDefaultPullRequestLookup(folder: {
  EnvironmentId: string;
  Cwd: string;
}): Omit<IPullRequestLookup, "$Id"> {
  return {
    EnvironmentId: folder.EnvironmentId,
    Cwd: folder.Cwd,
    Reference: null,
    PullRequest: null,
    Error: null,
  };
}

export const resolvePullRequest = action(
  function* resolvePullRequest(
    draft: IPullRequestLookup,
    reference: string | null,
    typing: boolean,
  ): OpenGenerator {
    if (reference === draft.Reference && draft.PullRequest !== null) return;
    draft.Reference = reference;
    draft.PullRequest = null;
    draft.Error = null;
    if (reference === null) return;
    if (typing) yield* open(delay(TYPING_MS));
    const [failure, found] = yield* attempt(
      open(
        resolvePullRequestEffect({
          EnvironmentId: draft.EnvironmentId,
          Cwd: draft.Cwd,
          Reference: reference,
        }),
      ),
      ServerError,
    );
    if (failure) draft.Error = failure.message;
    else draft.PullRequest = found;
  },
  { whileRunning: "restart" },
);

export interface IPullRequestHost {
  Kind: string | undefined;
  Provider: string;
  /** "pull request", "merge request" or "change request". */
  Term: string;
  /** What the field's placeholder calls one: "PR", "MR" or "change request". */
  Short: string;
}

/**
 * The host a reference belongs to. Follows PullRequestThreadDialog in
 * apps/web/src/components/PullRequestThreadDialog.tsx: a URL on another host's public site is that
 * host's, whatever the checkout's own remote is.
 */
export function pullRequestHost(
  provider: { kind: string; name: string } | null | undefined,
  reference: string | null,
): IPullRequestHost {
  const linked = sourceControlClients.parseChangeRequestUrl(reference ?? "");
  const foreign =
    linked !== null &&
    linked.definition.publicHost === linked.link.host &&
    linked.definition.kind !== provider?.kind;
  const definition = foreign ? linked.definition : sourceControlClients.get(provider?.kind);
  const { singular } = definition.changeRequest;
  return {
    Kind: foreign ? definition.kind : provider?.kind,
    Provider: (foreign ? "" : provider?.name) || definition.label,
    Term: singular,
    Short:
      singular === "merge request" ? "MR" : singular === "change request" ? "change request" : "PR",
  };
}

export default createProvider<IPullRequestLookup>("PullRequestLookup", { component: true });
