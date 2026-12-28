// Follows useReviewGuideWriter.ts, guideRunStore.ts, useGuideDiffFiles.ts and the watching half of
// PullRequestGuideRunCoordinator.tsx in apps/web/src/components/pullRequest/guide.
import type { SelectedLineRange } from "@pierre/diffs/types";
import { reviewGuideState, stopFilePaths } from "@t3tools/client-runtime/review-guide-tour";
import type { PullRequestReviewGuideResult } from "@t3tools/contracts";
import {
  action,
  type ActionGenerator,
  attempt,
  type Entity,
  handOff,
  inFlight,
  open,
  type OpenGenerator,
  publishToNearest,
} from "treflex";

import { delay } from "./Infrastructure/delay";
import { clockNowEffect } from "./Infrastructure/preferences";
import {
  type IPullRequestReference,
  pullRequestDiffEffect,
  reviewGuideEffect,
  writeReviewGuideEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import { toast } from "./Infrastructure/toasts";
import type { IGuideFollow } from "./PullRequest";
import {
  type IDiffSlice,
  type ILineAnchor,
  nextCursor,
  slicePaths,
  withSlice,
} from "./pullRequestDiff";
import { readableFailure } from "./pullRequestRules";

declare module "treflex" {
  interface MessageRegistry {
    /** A pull request got the first guide this client has seen of it. */
    "Guide/Arrived": { Reference: IPullRequestReference };
    /** An agent finished writing a guide that was being watched, or gave up on it. */
    "Guide/Settled": { Reference: IPullRequestReference; Title: string; Failure: string | null };
  }
}

const POLL_MS = 5_000;
const UNSEEN_RUN_MS = 60_000;

/** A run whose outcome is to be told. */
interface IGuideWatch {
  /** The outcomes there were before it, which aren't its own. */
  PreviousGuideAt: string | null;
  PreviousFailedAt: string | null;
  Since: number;
  SawRunning: boolean;
}

export interface IGuideProgress {
  Position: number;
  /** The stops read, by index. */
  Seen: number[];
}

/** A comment being written on lines a stop shows. */
export interface IGuideDraft extends ILineAnchor {
  Range: SelectedLineRange;
  Text: string;
}

/** A pull request's review guide and the reader's place in it, which every panel of it shares. */
export interface IReviewGuide extends Entity<IReviewGuide> {
  EnvironmentId: string;
  Reference: IPullRequestReference;
  Title: string;
  Data: PullRequestReviewGuideResult | null;
  Error?: string;
  /** The server hasn't yet said that it's writing one. */
  Starting: boolean;
  Watch: IGuideWatch | null;
  /** By the commit a guide was written for. */
  Progress: Record<string, IGuideProgress>;
  /** Its tab has been in front, so its diff is read. */
  Wanted: boolean;
  /** The commit the pull request is shown at. */
  Head: string;
  Diff: {
    /** The commits it was read for. */
    Key: string;
    Slices: IDiffSlice[];
    Error?: string;
  };
  /** By the place in the guide each is written at. */
  Drafts: Record<string, IGuideDraft>;
}

export const getDefaultReviewGuide = (
  environmentId: string,
  reference: IPullRequestReference,
  title: string,
): Omit<IReviewGuide, "$Id"> => ({
  EnvironmentId: environmentId,
  Reference: { ...reference },
  Title: title,
  Data: null,
  Starting: false,
  Watch: null,
  Progress: {},
  Wanted: false,
  Head: "",
  Diff: { Key: "", Slices: [] },
  Drafts: {},
});

const targetOf = ({ EnvironmentId, Reference }: IReviewGuide) => ({
  EnvironmentId,
  Reference: { ...Reference },
});

const START: IGuideProgress = { Position: 0, Seen: [] };

/** Where the reader is in the guide held, within its stops. */
export function guideProgress(held: IReviewGuide): IGuideProgress {
  const guide = held.Data?.guide;
  if (guide == null) return START;
  const { Position, Seen } = held.Progress[guide.headSha] ?? START;
  return { Position: Math.max(Math.min(Position, guide.stops.length - 1), 0), Seen: [...Seen] };
}

// A failed read keeps the last answer, whose run can no longer be confirmed.
export const isWriting = (held: IReviewGuide): boolean =>
  held.Starting || (held.Error === undefined && reviewGuideState(held.Data).running);

const pollGuide = action(
  function* pollGuide(draft: IReviewGuide): OpenGenerator {
    yield* open(delay(POLL_MS));
    if (draft.Watch !== null) yield* handOff(loadGuide(draft));
  },
  { whileRunning: "restart" },
);

function* settleRun(
  draft: IReviewGuide,
  watch: IGuideWatch,
  { guide, run }: PullRequestReviewGuideResult,
): ActionGenerator {
  const failure =
    run?._tag === "Failed" && run.failedAt !== watch.PreviousFailedAt ? run.detail : null;
  const written = guide !== null && guide.generatedAt !== watch.PreviousGuideAt;
  if (failure === null && !written) {
    if (watch.SawRunning || (yield* clockNowEffect()) - watch.Since > UNSEEN_RUN_MS)
      draft.Watch = null;
    else yield* handOff(pollGuide(draft));
    return;
  }
  draft.Watch = null;
  yield* publishToNearest(draft, "Guide/Settled", {
    Reference: { ...draft.Reference },
    Title: draft.Title,
    Failure: failure,
  });
}

function* takeAnswer(draft: IReviewGuide, data: PullRequestReviewGuideResult): ActionGenerator {
  const first = draft.Data?.guide == null && data.guide !== null;
  delete draft.Error;
  draft.Data = data;
  yield* followDiff(draft);
  if (first) yield* publishToNearest(draft, "Guide/Arrived", { Reference: { ...draft.Reference } });
  if (data.run?._tag === "Running") {
    draft.Watch = {
      PreviousGuideAt: data.guide?.generatedAt ?? null,
      PreviousFailedAt: null,
      Since: yield* clockNowEffect(),
      ...draft.Watch,
      SawRunning: true,
    };
    yield* handOff(pollGuide(draft));
  } else if (draft.Watch !== null) yield* settleRun(draft, { ...draft.Watch }, data);
}

export const loadGuide = action(
  function* loadGuide(draft: IReviewGuide): OpenGenerator {
    const [failure, data] = yield* attempt(open(reviewGuideEffect(targetOf(draft))), ServerError);
    if (failure) {
      draft.Error = failure.message;
      if (draft.Watch !== null) yield* handOff(pollGuide(draft));
      return;
    }
    yield* takeAnswer(draft, data);
  },
  { whileRunning: "restart" },
);

/** Has an agent write the guide, or write it again, which costs what the agent does. */
export const writeReviewGuide = action(
  function* writeReviewGuide(draft: IReviewGuide): OpenGenerator {
    if (isWriting(draft)) return;
    const { Data } = draft;
    draft.Starting = true;
    draft.Watch ??= {
      PreviousGuideAt: Data?.guide?.generatedAt ?? null,
      PreviousFailedAt: Data?.run?._tag === "Failed" ? Data.run.failedAt : null,
      Since: yield* clockNowEffect(),
      SawRunning: false,
    };
    const [failure, data] = yield* attempt(
      open(writeReviewGuideEffect(targetOf(draft))),
      ServerError,
    );
    draft.Starting = false;
    if (failure) {
      draft.Watch = null;
      yield* toast({
        Kind: "error",
        Title: "Could not start a review guide",
        Description: readableFailure(
          failure.message,
          "Check the review guide model in Settings → Source control & issues.",
        ),
      });
      return;
    }
    yield* takeAnswer(draft, data);
    // Restarts a read begun before the run, whose answer would look like the end of it.
    if (yield* inFlight(loadGuide, draft)) yield* handOff(loadGuide(draft));
  },
  { whileRunning: "ignore" },
);

const wantedPaths = (draft: IReviewGuide): readonly string[] => {
  const stop = draft.Data?.guide?.stops[guideProgress(draft).Position];
  return stop === undefined ? [] : stopFilePaths(stop);
};

/** The page to read next for the stop on screen, or undefined when its files are all here. */
function missingPage(draft: IReviewGuide): string | null | undefined {
  const wanted = wantedPaths(draft);
  if (!draft.Wanted || wanted.length === 0) return undefined;
  const { Slices } = draft.Diff;
  if (Slices.length === 0) return null;
  const held = slicePaths(Slices);
  return wanted.every((path) => held.has(path)) ? undefined : (nextCursor(Slices) ?? undefined);
}

export const loadGuideDiff = action(
  function* loadGuideDiff(draft: IReviewGuide): OpenGenerator {
    for (;;) {
      const cursor = missingPage(draft);
      if (cursor === undefined) return;
      const { Key } = draft.Diff;
      delete draft.Diff.Error;
      const [failure, page] = yield* attempt(
        open(
          pullRequestDiffEffect({
            ...targetOf(draft),
            ...(cursor === null ? {} : { Cursor: cursor }),
          }),
        ),
        ServerError,
      );
      if (draft.Diff.Key !== Key) continue;
      if (failure) {
        draft.Diff.Error = failure.message;
        return;
      }
      const slices = withSlice(draft.Diff.Slices, {
        Cursor: cursor,
        Patch: page.patch,
        Truncated: page.truncated,
        Next: page.nextCursor,
        Omitted: [...(page.omittedFileStats ?? [])],
        WithheldReadable: page.withheldFilesReadable === true,
      });
      // The same page again would be asked for without end.
      if (slices === null) return;
      draft.Diff.Slices = slices;
    }
  },
  { whileRunning: "ignore" },
);

function* followDiff(draft: IReviewGuide): ActionGenerator {
  const headSha = draft.Data?.guide?.headSha;
  if (headSha === undefined) return;
  const key = `${headSha}:${draft.Head}`;
  if (draft.Diff.Key !== key) draft.Diff = { Key: key, Slices: [] };
  if (missingPage(draft) !== undefined) yield* handOff(loadGuideDiff(draft));
}

/** Takes what a panel shows of the pull request, and reads what that needs. */
export const followReviewGuide = action(function* followReviewGuide(
  draft: IReviewGuide,
  { Title, Head, Front, Read }: Omit<IGuideFollow, "Reference" | "Arrived">,
): ActionGenerator {
  draft.Title = Title;
  draft.Head = Head;
  if (Front) draft.Wanted = true;
  yield* followDiff(draft);
  if (Read || (draft.Data === null && !(yield* inFlight(loadGuide, draft))))
    yield* handOff(loadGuide(draft));
});

function setProgress(draft: IReviewGuide, position: number, read: number | null): void {
  const headSha = draft.Data?.guide?.headSha;
  if (headSha === undefined) return;
  const { Seen } = guideProgress(draft);
  draft.Progress[headSha] = {
    Position: position,
    Seen: read === null ? Seen : [...new Set([...Seen, read])],
  };
}

/** Moves to a stop. Going forward counts the one left as read. */
export const goToStop = action(function* goToStop(
  draft: IReviewGuide,
  position: number,
): ActionGenerator {
  const { Position } = guideProgress(draft);
  setProgress(draft, position, position > Position ? Position : null);
  yield* followDiff(draft);
});

/** Counts the stop on screen as read, as leaving the last one does. */
export const finishTour = action(function* finishTour(draft: IReviewGuide): ActionGenerator {
  const { Position } = guideProgress(draft);
  setProgress(draft, Position, Position);
});

/** Puts a comment being written on lines at a place, or takes it away with null. */
export const setGuideDraft = action(function* setGuideDraft(
  draft: IReviewGuide,
  place: string,
  comment: IGuideDraft | null,
): ActionGenerator {
  if (comment === null) delete draft.Drafts[place];
  else draft.Drafts[place] = comment;
});

export const writeGuideDraft = action(function* writeGuideDraft(
  draft: IReviewGuide,
  place: string,
  text: string,
): ActionGenerator {
  const held = draft.Drafts[place];
  if (held !== undefined) held.Text = text;
});
