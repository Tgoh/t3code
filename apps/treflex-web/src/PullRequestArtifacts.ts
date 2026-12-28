// Follows apps/web/src/components/pullRequest/PullRequestArtifactsTab.tsx.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestArtifacts, PullRequestDetail } from "@t3tools/contracts";
import { action, type ActionGenerator, attempt, handOff, open, type OpenGenerator } from "treflex";

import { pullRequestArtifactsEffect } from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { type IPullRequestPanel, pullRequestTarget } from "./PullRequest";

export type IPullRequestArtifact = PullRequestArtifacts["items"][number];

export interface IPullRequestArtifacts {
  /** The head commit they're for, or null when the host didn't say. */
  Head: string | null;
  Page: number;
  /** Null until the page is read. */
  Items: readonly IPullRequestArtifact[] | null;
  More: boolean;
  Error?: string;
  /** The number of the one that's open. */
  Expanded: number | null;
  /** The HTML of those opened, by `artifactKey`. A null `Text` means the host sent none. */
  Html: Record<string, { Text: string | null; Error?: string }>;
}

const getDefaultArtifacts = (head: string | null, page: number): IPullRequestArtifacts => ({
  Head: head,
  Page: page,
  Items: null,
  More: false,
  Expanded: null,
  Html: {},
});

export const artifactKey = (item: IPullRequestArtifact) =>
  `${item.number}:${item.htmlUpdatedAt ?? ""}`;

/** Where the host lists them, or null when it keeps none. */
export const artifactsUrl = (detail: PullRequestDetail): string | null =>
  detail.capabilities.artifacts === true
    ? (sourceControlClients.get(detail.provider).changeRequestArtifactsUrl?.(detail.url) ?? null)
    : null;

const readOf = (draft: IPullRequestPanel, held: IPullRequestArtifacts) => ({
  ...pullRequestTarget(draft),
  Page: held.Page,
  ...(held.Head === null ? {} : { Head: held.Head }),
});

export const loadArtifacts = action(
  function* loadArtifacts(draft: IPullRequestPanel): OpenGenerator {
    if (draft.Artifacts === null) return;
    const [failure, read] = yield* attempt(
      open(pullRequestArtifactsEffect(readOf(draft, draft.Artifacts))),
      ServerError,
    );
    const { Artifacts } = draft;
    if (Artifacts === null) return;
    if (failure) {
      Artifacts.Error = failure.message;
      return;
    }
    delete Artifacts.Error;
    Artifacts.Items = read.items;
    Artifacts.More = read.hasNextPage;
    yield* readExpanded(draft);
  },
  { whileRunning: "restart" },
);

const loadHtml = action(
  function* loadHtml(draft: IPullRequestPanel, number: number, updatedAt: string): OpenGenerator {
    if (draft.Artifacts === null) return;
    const [failure, read] = yield* attempt(
      open(
        pullRequestArtifactsEffect({
          ...readOf(draft, draft.Artifacts),
          Html: { number, updatedAt },
        }),
      ),
      ServerError,
    );
    if (draft.Artifacts === null) return;
    draft.Artifacts.Html[`${number}:${updatedAt}`] = failure
      ? { Text: null, Error: failure.message }
      : { Text: read.html ?? null };
  },
  { whileRunning: "restart" },
);

function* readExpanded(draft: IPullRequestPanel): ActionGenerator {
  const { Artifacts } = draft;
  const item = Artifacts?.Items?.find((held) => held.number === Artifacts.Expanded);
  if (Artifacts === null || item?.htmlUpdatedAt === undefined) return;
  const held = Artifacts.Html[artifactKey(item)];
  if (held === undefined || held.Error !== undefined)
    yield* handOff(loadHtml(draft, item.number, item.htmlUpdatedAt));
}

/** Reads them once their tab is in front, and again when the pull request moves to other commits. */
export function* followArtifacts(draft: IPullRequestPanel): ActionGenerator {
  if (draft.Tab !== "artifacts" || draft.Detail === null || artifactsUrl(draft.Detail) === null)
    return;
  if (draft.Artifacts !== null && draft.Artifacts.Head === draft.SeenHead) return;
  draft.Artifacts = getDefaultArtifacts(draft.SeenHead, 1);
  yield* handOff(loadArtifacts(draft));
}

/** Has them read again: now if they're in front, otherwise when they next are. */
export function* refreshArtifacts(draft: IPullRequestPanel): ActionGenerator {
  if (draft.Artifacts === null) return;
  if (draft.Tab === "artifacts") yield* handOff(loadArtifacts(draft));
  else draft.Artifacts = null;
}

export const showArtifactPage = action(function* showArtifactPage(
  draft: IPullRequestPanel,
  page: number,
): ActionGenerator {
  if (draft.Artifacts === null) return;
  draft.Artifacts = getDefaultArtifacts(draft.Artifacts.Head, page);
  yield* handOff(loadArtifacts(draft));
});

export const toggleArtifact = action(function* toggleArtifact(
  draft: IPullRequestPanel,
  number: number,
): ActionGenerator {
  const { Artifacts } = draft;
  if (Artifacts === null) return;
  Artifacts.Expanded = Artifacts.Expanded === number ? null : number;
  yield* readExpanded(draft);
});
