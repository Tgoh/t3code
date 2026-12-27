import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import type {
  PullRequestActor,
  PullRequestChecksState,
  PullRequestReviewDecision,
  PullRequestState,
} from "@t3tools/contracts";
import { Dynamic } from "@solidjs/web";
import { createSignal, Show } from "solid-js";

import {
  CircleCheck,
  CircleDot,
  CircleX,
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestClosed,
  GitPullRequestDraft,
  UserCheck,
  UserRound,
  UserRoundX,
} from "./icons";
import { ADDED_TEXT, REMOVED_TEXT } from "./ui/notes";

// Follows PULL_REQUEST_STATE_PRESENTATION in
// apps/web/src/components/pullRequest/pullRequestIcons.tsx, and the checks and review tables in
// pullRequestPresentation.tsx beside it.

export type IPullRequestLook = "unknown" | "open" | "draft" | "closed" | "merged";

const LOOKS = {
  unknown: {
    Label: "Waiting for host state",
    Tone: "text-muted-foreground",
    Icon: GitPullRequestArrow,
  },
  open: {
    Label: "Open",
    Tone: "text-emerald-600 dark:text-emerald-300/90",
    Icon: GitPullRequestArrow,
  },
  draft: {
    Label: "Draft",
    Tone: "text-zinc-500 dark:text-zinc-400/80",
    Icon: GitPullRequestDraft,
  },
  closed: {
    Label: "Closed",
    Tone: "text-red-600 dark:text-red-300/90",
    Icon: GitPullRequestClosed,
  },
  merged: { Label: "Merged", Tone: "text-violet-600 dark:text-violet-300/90", Icon: GitMerge },
};

export function pullRequestLook(
  held: { state: PullRequestState; isDraft?: boolean | undefined } | null,
): IPullRequestLook {
  if (held === null) return "unknown";
  return held.state === "open" && held.isDraft === true ? "draft" : held.state;
}

export const lookLabel = (look: IPullRequestLook): string => LOOKS[look].Label;

export const lookTone = (look: IPullRequestLook): string => LOOKS[look].Tone;

/** The state's icon in the colour around it; `PullRequestIcon` has the state's own. */
export const PullRequestGlyph = (props: { look: IPullRequestLook; class?: string }) => (
  <Dynamic component={LOOKS[props.look].Icon} class={props.class} />
);

export function PullRequestIcon(props: { look: IPullRequestLook; class: string }) {
  return (
    <span class={`flex shrink-0 ${LOOKS[props.look].Tone}`}>
      <PullRequestGlyph look={props.look} class={props.class} />
    </span>
  );
}

const CHECKS = {
  passing: {
    Label: "All checks have passed",
    Tone: "text-emerald-600 dark:text-emerald-300/90",
    Icon: CircleCheck,
  },
  failing: { Label: "Some checks were not successful", Tone: "text-destructive", Icon: CircleX },
  pending: {
    Label: "Some checks haven't completed yet",
    Tone: "text-amber-600 dark:text-amber-400/90",
    Icon: CircleDot,
  },
} satisfies Record<PullRequestChecksState, object>;

const REVIEWS = {
  approved: {
    Label: "Approved",
    Tone: "text-emerald-600 dark:text-emerald-300/90",
    Icon: UserCheck,
  },
  "changes-requested": {
    Label: "Changes requested",
    Tone: "text-amber-600/90 dark:text-amber-400/80",
    Icon: UserRoundX,
  },
  "review-required": {
    Label: "Awaiting review",
    Tone: "text-muted-foreground/60",
    Icon: UserRound,
  },
} satisfies Record<PullRequestReviewDecision, object>;

function Signal(props: { of: (typeof CHECKS)[PullRequestChecksState] }) {
  return (
    <span
      class={`inline-flex shrink-0 ${props.of.Tone}`}
      role="img"
      aria-label={props.of.Label}
      data-tip={props.of.Label}
    >
      <Dynamic component={props.of.Icon} class="size-3.5" />
    </span>
  );
}

export const ChecksSignal = (props: { state: PullRequestChecksState }) => (
  <Signal of={CHECKS[props.state]} />
);

export const ReviewSignal = (props: { decision: PullRequestReviewDecision }) => (
  <Signal of={REVIEWS[props.decision]} />
);

/** Lines added and removed, or nothing when neither is. */
export function PullRequestDiffStat(props: { additions: number; deletions: number }) {
  return (
    <Show when={props.additions !== 0 || props.deletions !== 0}>
      <span
        role="group"
        aria-label={`${props.additions} additions, ${props.deletions} deletions`}
        class="inline-flex items-baseline gap-1 font-mono tabular-nums"
      >
        <span aria-hidden="true" class={ADDED_TEXT}>
          +{formatDiffCount(props.additions)}
        </span>
        <span aria-hidden="true" class={REMOVED_TEXT}>
          -{formatDiffCount(props.deletions)}
        </span>
      </span>
    </Show>
  );
}

export function ActorAvatar(props: { actor: PullRequestActor }) {
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const url = () => (props.actor.avatarUrl === failedUrl() ? null : props.actor.avatarUrl);
  return (
    <Show
      when={url()}
      fallback={
        <span
          aria-hidden="true"
          class="flex size-3.5 shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-medium text-muted-foreground"
        >
          {[...props.actor.login][0]?.toUpperCase()}
        </span>
      }
    >
      {(src) => (
        <img
          aria-hidden="true"
          alt=""
          src={src()}
          loading="lazy"
          class="size-3.5 shrink-0 rounded-full bg-muted object-cover"
          onError={() => setFailedUrl(src())}
        />
      )}
    </Show>
  );
}

/** What the pull request's host calls one: "pull request", "merge request" or "change request". */
export const changeRequestTerms = (url: string | undefined) =>
  (
    (url === undefined ? null : sourceControlClients.findByChangeRequestUrl(url)) ??
    sourceControlClients.get(undefined)
  ).changeRequest;
