import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import { pullRequestLabelColor } from "@t3tools/client-runtime/pull-request-list";
import type {
  PullRequestActor,
  PullRequestChecksState,
  PullRequestCheckStatus,
  PullRequestLabel,
  PullRequestReviewDecision,
  PullRequestState,
} from "@t3tools/contracts";
import { textDirection } from "@t3tools/shared/textDirection";
import { Dynamic, type JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";

import {
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleSlash,
  CircleX,
  GitMerge,
  GitPullRequestArrow,
  GitPullRequestClosed,
  GitPullRequestDraft,
  OctagonX,
  UserCheck,
  UserRound,
  UserRoundX,
} from "./icons";
import type { IReviewer, IReviewOutcome } from "./pullRequestConversation";
import { Badge } from "./ui/Badge";
import { ADDED_TEXT, REMOVED_TEXT } from "./ui/notes";
import { Spinner } from "./ui/Spinner";

// Follows PULL_REQUEST_STATE_PRESENTATION in
// apps/web/src/components/pullRequest/pullRequestIcons.tsx, and the checks, review, actor and label
// parts of pullRequestPresentation.tsx beside it.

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

export const checksLook = (state: PullRequestChecksState) => CHECKS[state];

const CHECK_ICONS = {
  "action-required": { Tone: "text-amber-600 dark:text-amber-400/90", Icon: CircleDot },
  success: { Tone: "text-emerald-600 dark:text-emerald-300/90", Icon: CircleCheck },
  failure: { Tone: "text-destructive", Icon: CircleX },
  cancelled: { Tone: "text-muted-foreground/70", Icon: OctagonX },
  skipped: { Tone: "text-muted-foreground/70", Icon: CircleSlash },
  neutral: { Tone: "text-muted-foreground/70", Icon: CircleDashed },
} satisfies Record<Exclude<PullRequestCheckStatus, "pending">, object>;

export function CheckStatusIcon(props: { status: PullRequestCheckStatus }) {
  const settled = () => (props.status === "pending" ? null : CHECK_ICONS[props.status]);
  return (
    <Show
      when={settled()}
      fallback={<Spinner aria-hidden="true" class="size-3.5 shrink-0 text-amber-500" />}
    >
      {(held) => (
        <Dynamic
          component={held().Icon}
          aria-hidden="true"
          class={`size-3.5 shrink-0 ${held().Tone}`}
        />
      )}
    </Show>
  );
}

// The rings are mixed with the background so an avatar underneath doesn't show through one.
const OUTCOMES = {
  approved: {
    Label: "Approved",
    Outdated: "Approved earlier changes",
    Icon: CircleCheck,
    Tone: "text-emerald-600 dark:text-emerald-300/90",
    Ring: "ring-2 ring-emerald-500 dark:ring-emerald-400",
    OutdatedRing:
      "ring-2 ring-[color-mix(in_srgb,var(--color-emerald-500)_35%,var(--background))] dark:ring-[color-mix(in_srgb,var(--color-emerald-400)_35%,var(--background))]",
    Fill: "fill-emerald-500 dark:fill-emerald-400",
    Badge: "success",
  },
  "changes-requested": {
    Label: "Changes requested",
    Outdated: "Changes requested earlier changes",
    Icon: CircleX,
    Tone: "text-destructive",
    Ring: "ring-2 ring-destructive",
    OutdatedRing: "ring-2 ring-[color-mix(in_srgb,var(--destructive)_35%,var(--background))]",
    Fill: "fill-destructive",
    Badge: "error",
  },
  dismissed: {
    Label: "Review dismissed",
    Outdated: "Review dismissed earlier changes",
    Icon: CircleDashed,
    Tone: "text-muted-foreground/70",
    Ring: "ring-2 ring-muted-foreground/60",
    OutdatedRing:
      "ring-2 ring-[color-mix(in_srgb,var(--contrast-muted-foreground)_30%,var(--background))]",
    Fill: "fill-muted-foreground",
    Badge: "outline",
  },
} as const satisfies Record<IReviewOutcome, object>;

export const outcomeLabel = (outcome: IReviewOutcome, outdated = false): string =>
  outdated ? OUTCOMES[outcome].Outdated : OUTCOMES[outcome].Label;
export const outcomeTone = (outcome: IReviewOutcome): string => OUTCOMES[outcome].Tone;

export const OutcomeIcon = (props: { outcome: IReviewOutcome; class: string }) => (
  <Dynamic
    component={OUTCOMES[props.outcome].Icon}
    aria-hidden="true"
    class={`shrink-0 ${OUTCOMES[props.outcome].Tone} ${props.class}`}
  />
);

/** A review's verdict; `historical` when its approval no longer stands. */
export function OutcomeBadge(props: { outcome: IReviewOutcome; historical: boolean }) {
  return (
    <Show
      when={!props.historical}
      fallback={
        <Badge size="sm" variant="outline">
          Previously approved
        </Badge>
      }
    >
      <Badge size="sm" variant={OUTCOMES[props.outcome].Badge}>
        <span class="inline-flex items-baseline gap-1">
          <Dynamic
            component={OUTCOMES[props.outcome].Icon}
            aria-hidden="true"
            class="size-3 self-center"
          />
          <span>{OUTCOMES[props.outcome].Label}</span>
        </span>
      </Badge>
    </Show>
  );
}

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

export const reviewLook = (decision: PullRequestReviewDecision) => REVIEWS[decision];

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

/** Someone on the host; one it no longer has reads as "ghost". */
export const actorLogin = (actor: PullRequestActor | null): string => actor?.login ?? "ghost";

export function actorName(actor: PullRequestActor | null): string {
  const login = actorLogin(actor);
  return actor?.name && actor.name !== login ? `${actor.name} (@${login})` : login;
}

export function ActorAvatar(props: { actor: PullRequestActor | null; size?: string }) {
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const url = () => {
    const held = props.actor?.avatarUrl ?? null;
    return held === failedUrl() ? null : held;
  };
  const size = () => props.size ?? "size-3.5";
  return (
    <Show
      when={url()}
      fallback={
        <span
          aria-hidden="true"
          class={`flex shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-medium text-muted-foreground ${size()}`}
        >
          {[...actorLogin(props.actor)][0]?.toUpperCase()}
        </span>
      }
    >
      {(src) => (
        <img
          aria-hidden="true"
          alt=""
          src={src()}
          loading="lazy"
          class={`shrink-0 rounded-full bg-muted object-cover ${size()}`}
          onError={() => setFailedUrl(src())}
        />
      )}
    </Show>
  );
}

/** Who wrote something, linked to their page on the host when it has one. */
export function ActorLabel(props: {
  actor: PullRequestActor | null;
  /** The pull request's, which the profile's address is read from. */
  url: string;
  avatarOnly?: boolean;
}) {
  const profile = () =>
    props.actor === null
      ? null
      : (sourceControlClients
          .findByChangeRequestUrl(props.url)
          ?.authorProfileUrl(props.actor, props.url) ?? null);
  const label = () => (
    <span class={`flex min-w-0 items-baseline ${props.avatarOnly === true ? "" : "gap-1.5"}`}>
      <ActorAvatar actor={props.actor} size="size-4 self-center" />
      <span class={props.avatarOnly === true ? "sr-only" : "truncate font-medium text-foreground"}>
        {actorLogin(props.actor)}
      </span>
    </span>
  );
  return (
    <Show
      when={profile()}
      fallback={
        <span class="flex min-w-0 shrink" data-tip={actorName(props.actor)}>
          {label()}
        </span>
      }
    >
      {(href) => (
        <a
          href={href()}
          target="_blank"
          rel="noopener"
          class="flex min-w-0 shrink rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label={`Open ${actorLogin(props.actor)}'s profile`}
          data-tip={`${actorName(props.actor)} · Open profile`}
        >
          {label()}
        </a>
      )}
    </Show>
  );
}

/** A reviewer's avatar, ringed and marked with the verdict they gave. */
export function ReviewerAvatar(props: { reviewer: IReviewer }) {
  const verdict = () => {
    const { Outcome, Outdated } = props.reviewer;
    return Outcome === null ? null : outcomeLabel(Outcome, Outdated);
  };
  const ring = () => {
    const { Outcome, Outdated } = props.reviewer;
    if (Outcome === null) return "";
    return Outdated ? OUTCOMES[Outcome].OutdatedRing : OUTCOMES[Outcome].Ring;
  };
  const name = () => actorName(props.reviewer.Actor);
  return (
    <span
      class={`relative rounded-full hover:z-10 ${ring()}`}
      data-tip={verdict() === null ? name() : `${name()}: ${verdict()}`}
      data-tip-side="bottom"
    >
      <ActorAvatar actor={props.reviewer.Actor} size="size-4" />
      <span class="sr-only">{actorLogin(props.reviewer.Actor)}</span>
      <Show when={props.reviewer.Outcome}>
        {(outcome) => (
          <>
            <Dynamic
              component={OUTCOMES[outcome()].Icon}
              aria-hidden="true"
              strokeWidth={3}
              class={`absolute -right-1 -bottom-1 size-3 text-background ${OUTCOMES[outcome()].Fill} ${props.reviewer.Outdated ? "opacity-50" : ""}`}
            />
            <span class="sr-only">{verdict()}</span>
          </>
        )}
      </Show>
    </span>
  );
}

export function LabelChip(props: {
  label: Pick<PullRequestLabel, "name" | "color" | "description">;
  /** Inside a list's row: smaller, and no stop of its own for the keyboard. */
  inRow?: boolean;
  /** After the name. */
  children?: JSX.Element;
}) {
  const color = () => pullRequestLabelColor(props.label.color);
  return (
    <Badge
      size={props.inRow ? "sm" : "default"}
      variant={color() ? "label" : "secondary"}
      class={`min-w-0 shrink! justify-start ${props.inRow ? "max-w-40" : "max-w-48"}`}
      style={{ "--label": color() || undefined }}
      tabindex={props.label.description && !props.inRow ? 0 : undefined}
      data-tip={props.label.description || undefined}
    >
      <span class="truncate" dir={textDirection(props.label.name)}>
        {props.label.name}
      </span>
      <Show when={props.label.description}>
        <span class="sr-only">: {props.label.description}</span>
      </Show>
      {props.children}
    </Badge>
  );
}

/** Between the facts on a line. */
export const Dot = () => (
  <span aria-hidden="true" class="shrink-0 text-muted-foreground/50">
    ·
  </span>
);

/** Names the host when it's a known one: "Open on GitHub". */
export function openOnHost(url: string | null): string {
  const host = url === null ? null : sourceControlClients.findByChangeRequestUrl(url);
  return host == null ? "Open on host" : `Open on ${host.label}`;
}

/** What the pull request's host calls one: "pull request", "merge request" or "change request". */
export const changeRequestTerms = (url: string | undefined) =>
  (
    (url === undefined ? null : sourceControlClients.findByChangeRequestUrl(url)) ??
    sourceControlClients.get(undefined)
  ).changeRequest;
