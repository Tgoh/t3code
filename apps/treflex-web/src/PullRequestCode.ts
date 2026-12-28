// Follows apps/web/src/components/pullRequest/PullRequestCodeTab.tsx and filesViewedStore.ts.
import type { SelectedLineRange } from "@pierre/diffs/types";
import type {
  PullRequestActivity,
  PullRequestDiffFileContentsInput,
  PullRequestThreadComment,
} from "@t3tools/contracts";
import {
  parsePullRequestAnchor,
  type PullRequestAnchorRange,
  pullRequestLinkCommit,
} from "@t3tools/shared/pullRequestAnchor";
import {
  action,
  type ActionGenerator,
  attempt,
  handOff,
  inFlight,
  open,
  type OpenGenerator,
} from "treflex";

import { delay } from "./Infrastructure/delay";
import {
  pullRequestDiffEffect,
  pullRequestFileContentsEffect,
  pullRequestFilesViewedEffect,
  pullRequestThreadCommentsEffect,
  tickPullRequestFilesEffect,
  tickPullRequestFilesLeavingEffect,
} from "./Infrastructure/pullRequests";
import { ServerError } from "./Infrastructure/serverError";
import type { IFileContents } from "./Infrastructure/sourceControlEffects";
import { toast } from "./Infrastructure/toasts";
import { type IPullRequestPanel, pullRequestTarget } from "./PullRequest";
import {
  foldAll,
  foldAsViewed,
  foldFile,
  getDefaultFolds,
  getDefaultViewed,
  type IDiffFolds,
  type IDiffSlice,
  type IFilesViewed,
  type ILineAnchor,
  linkedLines,
  nextCursor,
  slicePaths,
  withSlice,
} from "./pullRequestDiff";

/** A file the pages left out, once it's been asked for by itself. */
export interface IWithheldFile {
  Patch: string | null;
  Reading: boolean;
  Error?: string;
  /** The latest read, whose answer is the one to keep. */
  Read: number;
}

/** A comment being written on lines of the diff. */
export interface ILineDraft extends ILineAnchor {
  FileKey: string;
  /** The file's contents: once they change, its lines aren't the ones picked. */
  Version: number;
  Path: string;
  OldPath?: string;
  Range: SelectedLineRange;
  Text: string;
}

export interface IReply {
  Text: string;
  Open: boolean;
  Sending: boolean;
}

export interface IPullRequestCode {
  /** The head its reads are for, or "" to have them read again. */
  Version: string;
  /** The commit whose changes are shown, or null for them all. */
  Commit: string | null;
  Slices: IDiffSlice[];
  /** The page last asked for. */
  Cursor: string | null;
  Error?: string;
  /** By path. */
  Withheld: Record<string, IWithheldFile>;
  /** By `foldScope`. */
  Folds: Record<string, IDiffFolds>;
  Viewed: IFilesViewed;
  /** The path last ticked, which a tick with Shift held reaches from. */
  LastTicked: string | null;
  /** Whether whitespace changes are hidden, or null to follow the person's setting. */
  HidesWhitespace: boolean | null;
  Draft: ILineDraft | null;
  Replies: Record<string, IReply>;
  /** Comments past the ones the activity holds, by conversation. */
  Loaded: Record<
    string,
    { Comments: PullRequestThreadComment[]; Next: string | null; Loading: boolean }
  >;
  /** The resolved conversations drawn in full. */
  Shown: Record<string, boolean>;
  /** The conversations without a line on screen are listed. */
  OthersOpen: boolean;
  /** The file to scroll to, which shows even among hidden tests. `Id` changes to scroll again. */
  Reveal: { Path: string; Range: SelectedLineRange | null; Id: number } | null;
  LastReveal: number;
  /** A link being followed. Its commit is null once picked. */
  Link: {
    Commit: string | null;
    Digest: string | null;
    Range: PullRequestAnchorRange | null;
    /** A file opened from here rather than by a link, which gives no digest. */
    Path?: string;
  } | null;
}

const getDefaultCode = (): IPullRequestCode => ({
  Version: "",
  Commit: null,
  Slices: [],
  Cursor: null,
  Withheld: {},
  Folds: {},
  Viewed: getDefaultViewed(),
  LastTicked: null,
  HidesWhitespace: null,
  Draft: null,
  Replies: {},
  Loaded: {},
  Shown: {},
  OthersOpen: false,
  Reveal: null,
  LastReveal: 0,
  Link: null,
});

export const foldScope = (commit: string | null) => commit ?? "all";

// Both read back what they set: `??=` gives the plain object, which can't be written to.
function foldsOf(code: IPullRequestCode): IDiffFolds {
  const scope = foldScope(code.Commit);
  code.Folds[scope] ??= getDefaultFolds();
  return code.Folds[scope];
}

function codeOf(draft: IPullRequestPanel): IPullRequestCode {
  draft.Code ??= getDefaultCode();
  return draft.Code;
}

const commitOf = ({ Commit }: IPullRequestCode) => (Commit === null ? {} : { Commit });

function reveal(code: IPullRequestCode, path: string, range: SelectedLineRange | null): void {
  // Even when it's open, so a tick read later can't fold it.
  foldFile(foldsOf(code), path, false);
  code.LastReveal += 1;
  code.Reveal = { Path: path, Range: range, Id: code.LastReveal };
}

export const loadDiffPage = action(
  function* loadDiffPage(draft: IPullRequestPanel, cursor: string | null): OpenGenerator {
    if (draft.Code === null) return;
    const commit = draft.Code.Commit;
    draft.Code.Cursor = cursor;
    delete draft.Code.Error;
    const [failure, page] = yield* attempt(
      open(
        pullRequestDiffEffect({
          ...pullRequestTarget(draft),
          ...commitOf(draft.Code),
          ...(cursor === null ? {} : { Cursor: cursor }),
        }),
      ),
      ServerError,
    );
    const { Code } = draft;
    if (Code === null || Code.Commit !== commit) return;
    if (failure) {
      Code.Error = failure.message;
      return;
    }
    const slices = withSlice(Code.Slices, {
      Cursor: cursor,
      Patch: page.patch,
      Truncated: page.truncated,
      Next: page.nextCursor,
      Omitted: [...(page.omittedFileStats ?? [])],
      WithheldReadable: page.withheldFilesReadable === true,
    });
    if (slices !== null) Code.Slices = slices;
    yield* followLinkedFile(draft);
  },
  { whileRunning: "restart" },
);

/** Reads the page after the last one, unless a page is on its way or the last read failed. */
export const loadMoreFiles = action(function* loadMoreFiles(
  draft: IPullRequestPanel,
): ActionGenerator {
  const { Code } = draft;
  if (Code === null || Code.Error !== undefined || (yield* inFlight(loadDiffPage, draft))) return;
  const next = nextCursor(Code.Slices);
  if (next !== null) yield* handOff(loadDiffPage(draft, next));
});

export const retryDiff = action(function* retryDiff(draft: IPullRequestPanel): ActionGenerator {
  if (draft.Code !== null) yield* handOff(loadDiffPage(draft, draft.Code.Cursor));
});

export const loadWithheld = action(function* loadWithheld(
  draft: IPullRequestPanel,
  path: string,
): OpenGenerator {
  if (draft.Code === null) return;
  const before = draft.Code.Withheld[path];
  const read = (before?.Read ?? 0) + 1;
  const commit = draft.Code.Commit;
  draft.Code.Withheld[path] = { Patch: before?.Patch ?? null, Reading: true, Read: read };
  const [failure, page] = yield* attempt(
    open(
      pullRequestDiffEffect({ ...pullRequestTarget(draft), ...commitOf(draft.Code), Path: path }),
    ),
    ServerError,
  );
  const { Code } = draft;
  if (Code === null || Code.Commit !== commit || Code.Withheld[path]?.Read !== read) return;
  Code.Withheld[path] = {
    Patch: failure ? null : page.patch,
    Reading: false,
    Read: read,
    ...(failure ? { Error: failure.message } : {}),
  };
  if (!failure && before === undefined) foldFile(foldsOf(Code), path, false);
});

export const loadFilesViewed = action(
  function* loadFilesViewed(draft: IPullRequestPanel): OpenGenerator {
    const [failure, read] = yield* attempt(
      open(pullRequestFilesViewedEffect(pullRequestTarget(draft))),
      ServerError,
    );
    if (draft.Code === null) return;
    const { Viewed } = draft.Code;
    if (failure) {
      Viewed.Error = failure.message;
      return;
    }
    delete Viewed.Error;
    Viewed.States = Object.fromEntries(read.files.map(({ path, state }) => [path, state]));
    Viewed.Truncated = read.truncated;
    // Whatever this says of them: a push since the write can have made one stale.
    for (const [path, press] of Object.entries(Viewed.Pressed))
      if (press.State === "saved") delete Viewed.Pressed[path];
  },
  { whileRunning: "restart" },
);

function* readCode(draft: IPullRequestPanel, code: IPullRequestCode): ActionGenerator {
  yield* handOff(loadDiffPage(draft, null));
  for (const path of Object.keys(code.Withheld)) yield* handOff(loadWithheld(draft, path));
  if (draft.Detail?.capabilities.viewedFiles !== undefined) yield* handOff(loadFilesViewed(draft));
}

/** Reads the changes once their tab is in front, and again when the head moves. */
export function* followCode(draft: IPullRequestPanel): ActionGenerator {
  const { Detail } = draft;
  if (draft.Tab !== "code" || Detail?.capabilities.diff !== true) return;
  const code = codeOf(draft);
  const version = draft.SeenHead ?? Detail.headSha ?? Detail.updatedAt;
  if (code.Version === version) return;
  code.Version = version;
  yield* readCode(draft, code);
}

/** Has them read from the start: now if they're in front, otherwise when they next are. */
export function* refreshCode(draft: IPullRequestPanel): ActionGenerator {
  const { Code } = draft;
  if (Code === null) return;
  Code.Slices = [];
  delete Code.Error;
  if (draft.Tab === "code") yield* readCode(draft, Code);
  else Code.Version = "";
}

const CHUNK = 500;

const queued = ({ Pressed }: IFilesViewed) =>
  Object.entries(Pressed).filter(([, press]) => press.State === "queued");

const tickInput = (presses: ReturnType<typeof queued>) => ({
  files: presses.map(([path, { Viewed, Revision }]) => ({
    path,
    viewed: Viewed,
    ...(Revision === undefined ? {} : { revision: Revision }),
  })),
});

/** Sends the ticks still waiting, and has everything read again when it's next shown. */
export function* leaveCode(draft: IPullRequestPanel): ActionGenerator {
  const { Code } = draft;
  if (Code === null) return;
  Code.Version = "";
  const presses = queued(Code.Viewed);
  for (let at = 0; at < presses.length; at += CHUNK) {
    const batch = presses.slice(at, at + CHUNK);
    yield* tickPullRequestFilesLeavingEffect({
      ...pullRequestTarget(draft),
      Input: tickInput(batch),
    });
    for (const [path] of batch) Code.Viewed.Pressed[path]!.State = "saved";
  }
}

function setCommit(code: IPullRequestCode, commit: string | null): void {
  code.Commit = commit;
  code.Slices = [];
  code.Withheld = {};
  code.Draft = null;
  code.LastTicked = null;
  code.OthersOpen = false;
  code.Reveal = null;
  delete code.Error;
}

function* chooseCommit(draft: IPullRequestPanel, commit: string | null): ActionGenerator {
  const { Code } = draft;
  if (Code === null || Code.Commit === commit) return;
  setCommit(Code, commit);
  // Without a version they're read anyway once they're in front.
  if (Code.Version !== "") yield* handOff(loadDiffPage(draft, null));
}

export const pickCommit = action(chooseCommit);

/** Shows one commit's changes. */
export const showCommit = action(function* showCommit(
  draft: IPullRequestPanel,
  commit: string,
): ActionGenerator {
  draft.Tab = "code";
  draft.Code ??= getDefaultCode();
  yield* chooseCommit(draft, commit);
  yield* followCode(draft);
});

function* followLinkedFile(draft: IPullRequestPanel): ActionGenerator {
  const { Code } = draft;
  if (Code?.Link == null || Code.Link.Commit !== null) return;
  const { Digest, Range, Path } = Code.Link;
  let found = Digest === null ? null : linkedLines(Code.Slices, Digest, Range);
  if (Path !== undefined && slicePaths(Code.Slices).has(Path)) found = { Path, Range: null };
  if (found !== null) reveal(Code, found.Path, found.Range);
  const next = nextCursor(Code.Slices);
  const names = Digest !== null || Path !== undefined;
  if (!names || found !== null || (next === null && Code.Slices.length > 0)) Code.Link = null;
  else if (next !== null) yield* handOff(loadDiffPage(draft, next));
}

/** Shows a file among all the changes, reading on through their pages until it's there. */
export const openFileInCode = action(function* openFileInCode(
  draft: IPullRequestPanel,
  path: string,
): ActionGenerator {
  draft.Tab = "code";
  const code = codeOf(draft);
  code.Link = { Commit: null, Digest: null, Range: null, Path: path };
  yield* chooseCommit(draft, null);
  yield* followLinkedFile(draft);
  yield* followCode(draft);
});

/** Moves a link on to its commit, which only the activity can say is still part of this. */
function* followLinkedCommit(draft: IPullRequestPanel): ActionGenerator {
  const { Code, Activity } = draft;
  if (Code?.Link == null) return;
  const { Commit } = Code.Link;
  if (Commit !== null && Activity === null && draft.ActivityError === undefined) return;
  Code.Link.Commit = null;
  const known = Activity?.commits.some((held) => held.oid === Commit) === true;
  yield* chooseCommit(draft, known ? Commit : null);
  yield* followLinkedFile(draft);
}

/** Shows what a link to a pull request's changes names: a commit, a file or lines of one. */
export function* followCodeLink(draft: IPullRequestPanel, url: string): ActionGenerator {
  const anchor = parsePullRequestAnchor(url);
  if (anchor?.kind !== "diff" && anchor?.kind !== "code") return;
  draft.Tab = "code";
  codeOf(draft).Link = {
    Commit: pullRequestLinkCommit(url),
    Digest: anchor.kind === "diff" ? anchor.digest : null,
    Range: anchor.kind === "diff" ? anchor.range : null,
  };
  yield* followLinkedCommit(draft);
  yield* followCode(draft);
}

export const openThreadIds = (activity: PullRequestActivity | null): ReadonlySet<string> =>
  new Set(
    activity?.reviewThreads.filter((thread) => !thread.isResolved).map((thread) => thread.id),
  );

/** Settles what the tab shows against an activity just read. `wasOpen` are the ids open before it. */
export function* followActivity(
  draft: IPullRequestPanel,
  wasOpen: ReadonlySet<string>,
): ActionGenerator {
  const { Code, Activity } = draft;
  if (Code === null) return;
  yield* followLinkedCommit(draft);
  if (Activity === null) return;
  // One that's resolved while it's being read stays on screen.
  for (const thread of Activity.reviewThreads)
    if (thread.isResolved && wasOpen.has(thread.id)) Code.Shown[thread.id] = true;
  if (Code.Commit !== null && !Activity.commits.some((held) => held.oid === Code.Commit))
    yield* chooseCommit(draft, null);
}

export const foldDiffFile = action(function* foldDiffFile(
  draft: IPullRequestPanel,
  path: string,
  folded: boolean,
): ActionGenerator {
  if (draft.Code !== null) foldFile(foldsOf(draft.Code), path, folded);
});

export const foldDiffFiles = action(function* foldDiffFiles(
  draft: IPullRequestPanel,
  folded: boolean,
  shownTests: string[] | null,
): ActionGenerator {
  if (draft.Code !== null) foldAll(foldsOf(draft.Code), folded, shownTests);
});

export const revealDiffFile = action(function* revealDiffFile(
  draft: IPullRequestPanel,
  path: string,
): ActionGenerator {
  if (draft.Code !== null) reveal(draft.Code, path, null);
});

/** Changes what's on screen without reading anything. */
export const setCodeView = action(function* setCodeView(
  draft: IPullRequestPanel,
  view: Partial<Pick<IPullRequestCode, "HidesWhitespace" | "OthersOpen">>,
): ActionGenerator {
  if (draft.Code === null) return;
  Object.assign(draft.Code, view);
  if ("HidesWhitespace" in view) draft.Code.Draft = null;
});

export const showResolved = action(function* showResolved(
  draft: IPullRequestPanel,
  threadIds: string[],
  shown: boolean,
): ActionGenerator {
  for (const id of threadIds) if (draft.Code !== null) draft.Code.Shown[id] = shown;
});

const TICK_DELAY_MS = 400;

function* sendRest(draft: IPullRequestPanel): ActionGenerator {
  yield* handOff(sendTicks(draft));
}

const sendTicks = action(function* sendTicks(draft: IPullRequestPanel): OpenGenerator {
  if (draft.Code === null) return;
  const waiting = queued(draft.Code.Viewed);
  if (waiting.length === 0) return;
  const batch = waiting.slice(0, CHUNK).map(([path, press]) => [path, { ...press }] as const);
  for (const [path] of batch) draft.Code.Viewed.Pressed[path]!.State = "sent";
  if (waiting.length > CHUNK) yield* sendRest(draft);
  const [failure] = yield* attempt(
    open(
      tickPullRequestFilesEffect({
        ...pullRequestTarget(draft),
        Input: tickInput([...batch] as ReturnType<typeof queued>),
      }),
    ),
    ServerError,
  );
  if (draft.Code === null) return;
  const { Pressed } = draft.Code.Viewed;
  // One pressed again since is its own request's to settle.
  const mine = batch.filter(([path, press]) => Pressed[path]?.Press === press.Press);
  for (const [path] of mine) {
    if (failure) delete Pressed[path];
    else Pressed[path]!.State = "saved";
  }
  if (failure && mine.length === 0) return;
  if (failure) yield* toast({ Kind: "error", Title: "Could not update viewed files" });
  yield* handOff(loadFilesViewed(draft));
});

const queueTicks = action(
  function* queueTicks(draft: IPullRequestPanel): OpenGenerator {
    yield* open(delay(TICK_DELAY_MS));
    yield* handOff(sendTicks(draft));
  },
  { whileRunning: "restart" },
);

/** Marks files as viewed or not. `foldedByDefault` is the person's setting for a diff's files. */
export const tickFiles = action(function* tickFiles(
  draft: IPullRequestPanel,
  last: string,
  files: { Path: string; Revision?: string }[],
  viewed: boolean,
  foldedByDefault: boolean,
): ActionGenerator {
  if (draft.Code === null) return;
  const { Viewed } = draft.Code;
  draft.Code.LastTicked = last;
  for (const { Path, Revision } of files) {
    Viewed.LastPress += 1;
    Viewed.Pressed[Path] = {
      Viewed: viewed,
      Press: Viewed.LastPress,
      State: "queued",
      ...(Revision === undefined ? {} : { Revision }),
    };
    foldAsViewed(foldsOf(draft.Code), Path, viewed, foldedByDefault);
  }
  yield* handOff(queueTicks(draft));
});

export const loadThreadComments = action(function* loadThreadComments(
  draft: IPullRequestPanel,
  threadId: string,
  cursor: string,
): OpenGenerator {
  if (draft.Code === null || draft.Code.Loaded[threadId]?.Loading === true) return;
  const held = draft.Code.Loaded[threadId];
  draft.Code.Loaded[threadId] = {
    Comments: held?.Comments ?? [],
    Next: cursor,
    Loading: true,
  };
  const [failure, page] = yield* attempt(
    open(
      pullRequestThreadCommentsEffect({ ...pullRequestTarget(draft), Input: { threadId, cursor } }),
    ),
    ServerError,
  );
  const loaded = draft.Code?.Loaded[threadId];
  if (loaded === undefined) return;
  loaded.Loading = false;
  if (failure) {
    yield* toast({ Kind: "error", Title: "More comments could not be loaded" });
    return;
  }
  const known = new Set(loaded.Comments.map((comment) => comment.id));
  loaded.Comments = [
    ...loaded.Comments,
    ...page.comments.filter((comment) => !known.has(comment.id)),
  ];
  loaded.Next = page.nextCursor;
});

type IContentsRead = IFileContents | { Error: string };

/** Both sides of a changed file, for the lines between its hunks, in `commit` or in all of it. */
export const readDiffFile = action(function* readDiffFile(
  draft: IPullRequestPanel,
  file: Pick<PullRequestDiffFileContentsInput, "changeType" | "oldPath" | "newPath">,
  commit: string | null,
): OpenGenerator<IContentsRead> {
  const [failure, read] = yield* attempt(
    open(
      pullRequestFileContentsEffect({
        ...pullRequestTarget(draft),
        Input: { ...file, ...(commit === null ? {} : { commit }) },
      }),
    ),
    ServerError,
  );
  return failure ? { Error: failure.message } : { Old: read.oldContents, New: read.newContents };
});
