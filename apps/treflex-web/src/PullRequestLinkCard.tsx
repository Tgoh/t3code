// Follows apps/web/src/components/pullRequest/PullRequestLinkPreview.tsx.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type {
  PullRequestActivity,
  PullRequestComment,
  PullRequestCommit,
  PullRequestPreview,
} from "@t3tools/contracts";
import { parsePullRequestAnchor, pullRequestLinkCommit } from "@t3tools/shared/pullRequestAnchor";
import { textDirection } from "@t3tools/shared/textDirection";
import { type Accessor, createMemo, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { action, attempt, type Entity, open, type OpenGenerator } from "treflex";
import { createProvider, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { minute } from "./Infrastructure/clock";
import {
  type IPullRequestReference,
  pullRequestActivityEffect,
  pullRequestPreviewEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { previewReference } from "./LinkedPullRequests";
import { linkedComment, reviewOutcome } from "./pullRequestConversation";
import {
  ActorAvatar,
  actorLogin,
  actorName,
  lookLabel,
  OutcomeBadge,
  PullRequestIcon,
  pullRequestLook,
} from "./pullRequestLook";
import { commentPreview } from "./pullRequestMarkdown";
import { relativeTimeAgo } from "./timestamps";
import { hoverCard } from "./ui/Tooltip";

interface ILinkCard extends Entity<ILinkCard> {
  EnvironmentId: string;
  PullRequest: PullRequestPreview | null;
  /** Read only for a link to a comment or a commit. */
  Activity: PullRequestActivity | null;
  Failed: boolean;
}

const LinkCard = createProvider<ILinkCard>("PullRequestLinkCard", { component: true });

const readLinkCard = action(function* readLinkCard(
  draft: ILinkCard,
  reference: IPullRequestReference,
): OpenGenerator {
  const [failure, found] = yield* attempt(
    open(
      pullRequestPreviewEffect({ EnvironmentId: draft.EnvironmentId, Reference: { ...reference } }),
    ),
    ServerError,
  );
  if (failure) draft.Failed = true;
  else draft.PullRequest = found;
});

const readLinkSubject = action(function* readLinkSubject(
  draft: ILinkCard,
  reference: IPullRequestReference,
): OpenGenerator {
  const [failure, activity] = yield* attempt(
    open(
      pullRequestActivityEffect({
        EnvironmentId: draft.EnvironmentId,
        Reference: { ...reference },
      }),
    ),
    ServerError,
  );
  if (!failure) draft.Activity = activity;
});

function Ago(props: { at: string }) {
  const now = useSelect(minute, useProvider(Environment));
  return (
    <time class="shrink-0" datetime={props.at}>
      {relativeTimeAgo(props.at, now())}
    </time>
  );
}

const BY = "mt-2 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground";
const TITLE = "text-sm font-medium leading-snug text-foreground text-pretty";

function LinkedComment(props: { comment: PullRequestComment; excerpt: string }) {
  const outcome = () => reviewOutcome(props.comment.reviewState);
  return (
    <>
      <div class={BY}>
        <ActorAvatar actor={props.comment.author} size="size-4" />
        <span class="min-w-0 truncate font-medium text-foreground">
          {actorLogin(props.comment.author)}
        </span>
        <Show when={outcome()} fallback={<span class="shrink-0">commented</span>}>
          {(held) => (
            <OutcomeBadge outcome={held()} historical={props.comment.approvalConfirmed === false} />
          )}
        </Show>
        <span aria-hidden="true">·</span>
        <Ago at={props.comment.createdAt} />
      </div>
      <Show when={props.excerpt}>
        <p
          dir={textDirection(props.excerpt)}
          class="mt-1.5 line-clamp-4 text-xs leading-relaxed text-foreground text-pretty"
        >
          {props.excerpt}
        </p>
      </Show>
    </>
  );
}

function LinkedCommit(props: { commit: PullRequestCommit }) {
  const author = () => props.commit.authors?.[0];
  return (
    <>
      <p dir={textDirection(props.commit.messageHeadline)} class={`mt-2 ${TITLE}`}>
        {props.commit.messageHeadline}
      </p>
      <div class={BY}>
        <code class="shrink-0 font-mono">{props.commit.oid.slice(0, 7)}</code>
        <Show when={author()}>
          {(held) => (
            <>
              <span aria-hidden="true">·</span>
              <ActorAvatar actor={held()} size="size-4" />
              <span class="min-w-0 truncate">{actorLogin(held())}</span>
            </>
          )}
        </Show>
        <span aria-hidden="true">·</span>
        <Ago at={props.commit.committedDate} />
      </div>
    </>
  );
}

/** What a link to a pull request, or to a comment or commit in it, leads to. Read as it opens. */
function Card(props: { url: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const card = useProvider(LinkCard, () =>
    untrack(() => ({
      EnvironmentId: environmentState().EnvironmentId,
      PullRequest: null,
      Activity: null,
      Failed: false,
    })),
  );
  const cardState = useEntity(card);
  const url = untrack(() => props.url);
  const oid = pullRequestLinkCommit(url);
  const reference = untrack(() => {
    const { EnvironmentId, Replica } = environmentState();
    return previewReference(EnvironmentId, Replica.Shell.Projects, null, url);
  });
  onSettled(() => {
    if (reference === null) return;
    void dispatch(readLinkCard, card, reference);
    if (oid !== null || parsePullRequestAnchor(url)?.kind === "timeline")
      void dispatch(readLinkSubject, card, reference);
  });
  const comment = createMemo(() => {
    const { Activity } = cardState();
    return Activity && linkedComment(url, Activity);
  });
  const commit = () =>
    oid === null
      ? undefined
      : cardState().Activity?.commits.find((held) => held.oid.toLowerCase() === oid);
  const provider = sourceControlClients.findByChangeRequestUrl(url)?.kind;
  return (
    <Show when={reference !== null && !cardState().Failed} fallback={url}>
      <Show when={cardState().PullRequest} fallback="Loading…">
        {(held) => (
          <div class="w-76 max-w-full min-w-0 py-1.5">
            <div class="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
              <span class="min-w-0 truncate">{held().repository}</span>
              <span class="shrink-0">#{held().number}</span>
              <span aria-hidden="true">·</span>
              <span class="inline-flex shrink-0 items-center gap-1">
                <PullRequestIcon look={pullRequestLook(held())} class="size-3" />
                {lookLabel(pullRequestLook(held()))}
              </span>
            </div>
            <Switch
              fallback={
                <>
                  <p dir={textDirection(held().title)} class={`mt-1 ${TITLE}`}>
                    {held().title}
                  </p>
                  <div class={BY}>
                    <ActorAvatar actor={held().author} size="size-4" />
                    <span class="min-w-0 truncate">{actorName(held().author)}</span>
                    <span aria-hidden="true">·</span>
                    <span class="shrink-0">
                      opened <Ago at={held().createdAt} />
                    </span>
                  </div>
                </>
              }
            >
              <Match when={comment()}>
                {(found) => (
                  <LinkedComment
                    comment={found()}
                    excerpt={commentPreview(found().body, provider)}
                  />
                )}
              </Match>
              <Match when={commit()}>{(found) => <LinkedCommit commit={found()} />}</Match>
            </Switch>
          </div>
        )}
      </Show>
    </Show>
  );
}

/** The attributes that give a link its card, or none for a link that isn't a pull request's. */
export function usePullRequestLinkCard(url: Accessor<string>) {
  const card = hoverCard(Card, {
    get url() {
      return url();
    },
  });
  const isPull = createMemo(() => sourceControlClients.parseChangeRequestUrl(url()) !== null);
  return () =>
    isPull() ? { ref: card, "data-tip": "", "data-tip-hoverable": "", "data-tip-delay": 350 } : {};
}
