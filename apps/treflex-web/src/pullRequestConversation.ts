import { matchesPullRequestCommentFilter } from "@t3tools/client-runtime/pull-request-activity-filter";
import { pullRequestReviewerEntries } from "@t3tools/client-runtime/pull-request-reviewers";
import { orderByTime } from "@t3tools/client-runtime/time-order";
import {
  type PullRequestActivity,
  type PullRequestActor,
  type PullRequestComment,
  type PullRequestCommit,
  type PullRequestConversationThread,
  pullRequestConversationThreads,
  type PullRequestDetail,
} from "@t3tools/contracts";
import {
  parsePullRequestAnchor,
  pullRequestAnchorMatchesUrl,
  resolvePullRequestReviewAnchor,
} from "@t3tools/shared/pullRequestAnchor";

// Follows apps/web/src/components/pullRequest/pullRequestDetail.logic.ts.

export type IReviewOutcome = "approved" | "changes-requested" | "dismissed";

/** The verdict a review gave, or null when it only commented. */
export function reviewOutcome(state: string | null): IReviewOutcome | null {
  const held = state?.trim().toLowerCase().replaceAll("_", "-");
  return held === "approved" || held === "changes-requested" || held === "dismissed" ? held : null;
}

export interface IReviewer {
  Actor: PullRequestActor | null;
  Outcome: IReviewOutcome | null;
  /** The verdict was given before the latest commits. */
  Outdated: boolean;
}

/** Everyone asked for a review, then those who gave a verdict unasked. */
export function reviewersOf(
  requested: ReadonlyArray<PullRequestActor>,
  activity: PullRequestActivity | null,
): IReviewer[] {
  const verdicts = pullRequestReviewerEntries(activity).flatMap((entry): IReviewer[] => {
    const Outcome = reviewOutcome(entry.reviewState);
    return Outcome === null ? [] : [{ Actor: entry.author, Outcome, Outdated: entry.outdated }];
  });
  const login = (actor: PullRequestActor | null) => actor?.login.toLowerCase();
  const asked = new Set(requested.map(login));
  return [
    ...requested.map(
      (actor) =>
        verdicts.find((verdict) => login(verdict.Actor) === login(actor)) ?? {
          Actor: actor,
          Outcome: null,
          Outdated: false,
        },
    ),
    ...verdicts.filter((verdict) => verdict.Actor === null || !asked.has(login(verdict.Actor))),
  ];
}

/** The text without the blank lines around it. Leading spaces stay: four open a code block. */
export const trimBody = (body: string): string => body.replace(/^\s*\n/u, "").trimEnd();

/** A comment's trimmed text, or null when it's only HTML comments. */
export const visibleBody = (body: string): string | null =>
  body.replace(/<!--[\s\S]*?-->/gu, "").trim() === "" ? null : trimBody(body);

export interface ICommentItem {
  Kind: "comment";
  Id: string;
  At: string;
  Root: PullRequestComment;
}

export interface IThreadItem {
  Kind: "thread";
  Id: string;
  At: string;
  Root: PullRequestComment;
  Replies: PullRequestComment[];
  Thread: PullRequestConversationThread;
  /** Replies the host has that weren't sent, when it says how many. */
  Unread: number;
  HasUnread: boolean;
  /** Where to read the rest. */
  Url: string | null;
}

export type IConversationItem = ICommentItem | IThreadItem;

const instant = (iso: string) => Date.parse(iso);

/** A pull request's comments, oldest first, with each review thread as one item. */
export function conversationItems(activity: PullRequestActivity): IConversationItem[] {
  const byId = new Map(activity.comments.map((comment) => [comment.id, comment]));
  const claimed = new Set<string>();
  const threads: IThreadItem[] = [];
  for (const thread of pullRequestConversationThreads(activity)) {
    const [root, ...replies] = thread.comments
      .map(
        (comment): PullRequestComment =>
          byId.get(comment.id) ?? {
            ...comment,
            kind: "review-comment",
            path: thread.path,
            reviewState: null,
          },
      )
      .toSorted((left, right) => instant(left.createdAt) - instant(right.createdAt));
    if (root === undefined) continue;
    const comments = [root, ...replies];
    for (const comment of comments) claimed.add(comment.id);
    const unread = Math.max(0, (thread.commentCount ?? comments.length) - comments.length);
    threads.push({
      Kind: "thread",
      Id: thread.id,
      At: root.createdAt,
      Root: root,
      Replies: replies,
      Thread: thread,
      Unread: unread,
      HasUnread: unread > 0 || thread.nextCommentsCursor !== undefined,
      Url: comments.find((comment) => comment.url !== null)?.url ?? null,
    });
  }
  threads.sort((left, right) => instant(left.At) - instant(right.At));
  const items: IConversationItem[] = [];
  let next = 0;
  // Loose comments keep the host's order, which its timestamps don't always agree with.
  for (const comment of activity.comments) {
    if (claimed.has(comment.id)) continue;
    while (next < threads.length && instant(threads[next]!.At) < instant(comment.createdAt))
      items.push(threads[next++]!);
    items.push({ Kind: "comment", Id: comment.id, At: comment.createdAt, Root: comment });
  }
  return [...items, ...threads.slice(next)];
}

export const itemComments = (item: IConversationItem): PullRequestComment[] =>
  item.Kind === "comment" ? [item.Root] : [item.Root, ...item.Replies];

/** The comment a link names, or null when the activity doesn't have it. */
export function linkedComment(
  url: string,
  activity: PullRequestActivity,
): PullRequestComment | null {
  const place = parsePullRequestAnchor(url);
  if (place?.kind !== "timeline") return null;
  const anchor = resolvePullRequestReviewAnchor(
    place.anchor,
    activity.comments,
    activity.reviewThreads,
  );
  return (
    conversationItems(activity)
      .flatMap(itemComments)
      .find((comment) => pullRequestAnchorMatchesUrl(anchor, comment.url)) ?? null
  );
}

export const commentCount = (items: readonly IConversationItem[]): number =>
  items.reduce((count, item) => count + itemComments(item).length, 0);

export interface ICommentFilter {
  Bots: boolean;
  Resolved: boolean;
}

export const filterItems = (
  items: readonly IConversationItem[],
  filter: ICommentFilter,
  provider: PullRequestDetail["provider"],
): IConversationItem[] =>
  items.filter(
    (item) =>
      (filter.Resolved || item.Kind === "comment" || !item.Thread.isResolved) &&
      // A person's reply keeps the bot's finding it answers.
      itemComments(item).some((comment) =>
        matchesPullRequestCommentFilter(
          comment,
          { bots: filter.Bots, resolved: filter.Resolved },
          provider,
        ),
      ),
  );

export type ITimelineEvent =
  | IConversationItem
  | { Kind: "commit"; Id: string; At: string; Commit: PullRequestCommit }
  | {
      Kind: "opened" | "merged" | "closed";
      Id: string;
      At: string;
      Actor: PullRequestActor | null;
    };

export type ITimelineRow =
  | { Kind: "event"; Id: string; Event: ITimelineEvent }
  /** Plain comments in a row, folded into one. */
  | { Kind: "comments"; Id: string; Comments: ICommentItem[] };

/** Everything that happened to the pull request, in the order asked for. */
export function timelineEvents(
  detail: Pick<PullRequestDetail, "createdAt" | "author" | "mergedAt" | "mergedBy" | "closedAt">,
  activity: PullRequestActivity,
  order: "newest" | "oldest",
): ITimelineEvent[] {
  const events: ITimelineEvent[] = [
    {
      Kind: "opened",
      Id: "opened",
      At: detail.createdAt,
      Actor: activity.author ?? detail.author,
    },
    ...activity.commits.map((commit) => ({
      Kind: "commit" as const,
      Id: commit.oid,
      At: commit.committedDate,
      Commit: commit,
    })),
    ...conversationItems(activity),
  ];
  // GitHub gives a merge both times.
  if (detail.mergedAt !== null)
    events.push({ Kind: "merged", Id: "merged", At: detail.mergedAt, Actor: null });
  else if (detail.closedAt !== null)
    events.push({ Kind: "closed", Id: "closed", At: detail.closedAt, Actor: null });
  return orderByTime(events, (event) => event.At, order === "newest");
}

export function timelineRows(
  events: readonly ITimelineEvent[],
  order: "newest" | "oldest",
): ITimelineRow[] {
  const rows: ITimelineRow[] = [];
  let group: ICommentItem[] | null = null;
  for (const event of events) {
    if (event.Kind === "comment" && reviewOutcome(event.Root.reviewState) === null) {
      if (group === null) {
        group = [];
        rows.push({ Kind: "comments", Id: "", Comments: group });
      }
      group.push(event);
    } else {
      group = null;
      rows.push({ Kind: "event", Id: event.Id, Event: event });
    }
  }
  // Named by its oldest comment, so an open group stays open as new ones join it.
  return rows.map((row) =>
    row.Kind === "event"
      ? row
      : { ...row, Id: `comments:${row.Comments.at(order === "newest" ? -1 : 0)!.Id}` },
  );
}
