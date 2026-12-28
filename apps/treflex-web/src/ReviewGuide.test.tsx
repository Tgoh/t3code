import { flush } from "solid-js";
import { settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { referencedRecords } from "./contextRecords";
import type { IDiffMark } from "./DiffViewer";
import type { GuideDiff } from "./GuideDiff";
import { serverFailure } from "./Infrastructure/serverError";
import { pullRequestKey, setPullRequestView } from "./PullRequest";
import { shownSurface } from "./RightPanel";
import { openGuide } from "./ReviewGuides";
// The panel imports this lazily, which would count against the first test's wait.
import "./ReviewGuideTab";
import { AT, CAPABILITIES, DETAIL, REFERENCE, shownPullRequest } from "./testing/pullRequest";
import { pullReference, pullsApp } from "./testing/pulls";
import { configSnapshot, replayProvider, WIRE_SETTINGS } from "./testing/server";

// Pierre draws into a shadow root jsdom can't lay out, so this shows what it's given instead.
vi.mock("./GuideDiff", () => ({
  GuideDiff: (props: Parameters<typeof GuideDiff<IDiffMark>>[0]) => (
    <div data-diff={props.file.name}>
      {props.header?.()}
      <button
        type="button"
        disabled={!props.pickable}
        onClick={() => props.onPick({ start: 1, end: 1, side: "additions" }, false)}
      >
        {`Pick in ${props.file.name}`}
      </button>
      {props.marks.map(({ metadata }) => props.mark(() => metadata))}
    </div>
  ),
}));

const letters: ((event: KeyboardEvent) => boolean)[] = [];
vi.mock("./navigation", async (original) => {
  const actual = await original<typeof import("./navigation")>();
  return {
    ...actual,
    useNavigation: () => ({
      ...actual.useNavigation(),
      takeLetters: (handler: (event: KeyboardEvent) => boolean) => {
        letters.push(handler);
        return () => void letters.splice(letters.indexOf(handler), 1);
      },
    }),
  };
});

const patchOf = (path: string) =>
  [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,2 +1,2 @@",
    "-one",
    "+one changed",
    " two",
    "",
  ].join("\n");

const stop = (title: string, path: string) => ({
  title,
  summary: `About ${title}.`,
  attention: null,
  excerpts: [{ path, side: "new", start: 1, end: 2, caption: "" }],
  files: [{ path }],
  notes: [],
  questions: [`Why ${title}?`],
});

const guideOf = (generatedAt = AT, headSha = DETAIL.headSha) => ({
  headSha,
  generatedAt,
  modelSelection: { instanceId: "replay", model: "replay" },
  stops: [stop("The panel", "a.ts"), stop("The tab", "b.ts")],
});

const answer = (guide: object | null, run: object | null = null) => ({
  guide,
  run,
  currentHeadSha: DETAIL.headSha,
});

const running = { _tag: "Running", headSha: DETAIL.headSha, startedAt: AT };

async function shown({
  held = answer(guideOf()),
  guides = true,
  start,
}: {
  held?: object;
  guides?: boolean;
  start?: () => object;
} = {}) {
  letters.length = 0;
  const host = { Guide: held };
  const waits: (() => void)[] = [];
  const guideReads = vi.fn(() => host.Guide);
  const starts = vi.fn(start ?? (() => answer(null, running)));
  const diffs = vi.fn(({ Cursor }: { Cursor?: string }) =>
    Cursor === undefined
      ? { patch: patchOf("a.ts"), truncated: false, nextCursor: "2" }
      : { patch: patchOf("b.ts"), truncated: false, nextCursor: null },
  );
  const app = await shownPullRequest({
    guides,
    detail: () => ({ ...DETAIL, capabilities: { ...CAPABILITIES, diff: true } }),
    writes: {
      reviewGuide: guideReads,
      writeReviewGuide: starts,
      pullRequestDiff: diffs,
      delay: () => new Promise<void>((resolve) => waits.push(resolve)),
    },
  });
  const say = () => app.host.textContent ?? "";
  const front = async () => {
    await app.press("Guide");
    await vi.waitUntil(() => {
      flush();
      return app.host.querySelector("[class*='guide'], .min-h-48, .py-10") !== null;
    });
    await settled();
    flush();
  };
  /** Lets the wait before the next look at a run end. */
  const poll = async () => {
    await vi.waitUntil(() => waits.length > 0);
    for (const end of waits.splice(0)) end();
    await settled();
    flush();
  };
  const guide = () => app.server.environment().Local.Guides[pullRequestKey(REFERENCE)]!;
  return { ...app, hosted: host, guideReads, starts, diffs, say, front, poll, guide };
}

describe("a pull request's guide", () => {
  it("isn't offered or read while the setting is off", async () => {
    const app = await shown({ guides: false });
    expect(app.control("Guide")).toBeUndefined();
    expect(app.control("Summary")).toBeDefined();
    expect(app.guideReads).not.toHaveBeenCalled();
  });

  it("is read once the setting is turned on, with its tab already picked", async () => {
    const app = await shown({ guides: false });
    await app.server.runtime.dispatch(setPullRequestView, app.panel().$Id, { Tab: "guide" });
    await settled();
    expect(app.guideReads).not.toHaveBeenCalled();
    const { config, ...rest } = configSnapshot([replayProvider()], {
      ...WIRE_SETTINGS,
      favorites: [],
      reviewGuidesEnabled: true,
    });
    await app.server.sendConfig({ ...rest, config });
    await settled();
    await app.server.sendConfig({ ...rest, config });
    await settled();
    flush();
    expect(app.guideReads).toHaveBeenCalledTimes(1);
    expect(app.diffs).toHaveBeenCalledTimes(1);
  });

  it("is read with the pull request, and its diff once the tab is in front", async () => {
    const app = await shown();
    expect(app.guideReads).toHaveBeenCalledTimes(1);
    expect(app.diffs).not.toHaveBeenCalled();
    await app.front();
    expect(app.say()).toContain("Stop 1 of 2");
    expect(app.host.querySelector("[data-diff='a.ts']")).not.toBeNull();
    expect(app.diffs).toHaveBeenCalledTimes(1);
    await app.press("Next: The tab");
    expect(app.diffs).toHaveBeenCalledTimes(2);
    expect(app.host.querySelector("[data-diff='b.ts']")).not.toBeNull();
    expect(app.say()).toContain("1 of 2 read");
  });

  it("moves between stops with J and K, and finishes in the review box", async () => {
    const app = await shown();
    await app.front();
    const key = async (letter: string, more: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key: letter, ...more });
      const taken = letters.some((take) => take(event));
      await settled();
      flush();
      return taken;
    };
    expect(await key("j", { ctrlKey: true })).toBe(false);
    expect(await key("j")).toBe(true);
    expect(app.say()).toContain("Stop 2 of 2");
    await key("k");
    expect(app.say()).toContain("Stop 1 of 2");
    await key("j");
    await app.press("Finish review");
    expect(app.panel().Composer).toBe("review");
    expect(app.say()).toContain("2 of 2 read");
    await app.press("Summary");
    expect(letters).toHaveLength(0);
  });

  it("keeps the reader's place when the tab is left, and starts over for a new guide", async () => {
    const app = await shown();
    await app.front();
    await app.press("Next stop");
    await app.press("Summary");
    await app.press("Guide");
    expect(app.say()).toContain("Stop 2 of 2");
    app.hosted.Guide = answer(guideOf("2026-01-02T00:00:00.000Z", "bbbbbbbb2"));
    await app.changed("all");
    expect(app.say()).toContain("Stop 1 of 2");
    expect(app.say()).toContain("Written before the latest push.");
  });
});

describe("having a guide written", () => {
  it("watches the run and says when it's ready", async () => {
    const app = await shown({ held: answer(null) });
    await app.front();
    expect(app.say()).toContain("No review guide yet");
    app.hosted.Guide = answer(null, running);
    await app.press("Write guide");
    expect(app.say()).toContain("Writing a review guide");
    await app.poll();
    expect(app.server.device.Guides).toEqual([]);
    app.hosted.Guide = answer(guideOf());
    await app.poll();
    expect(app.say()).toContain("Stop 1 of 2");
    expect(app.starts).toHaveBeenCalledTimes(1);
    expect(app.server.device.Guides).toMatchObject([
      { Name: "Add a panel", Failure: null, Shown: true },
    ]);
  });

  it("says why a run failed, and not again for the same failure", async () => {
    const failed = { _tag: "Failed", headSha: DETAIL.headSha, failedAt: AT, detail: "No model." };
    const app = await shown({ held: answer(null, running) });
    await app.press("Summary");
    app.hosted.Guide = answer(null, failed);
    await app.poll();
    expect(app.server.device.Guides).toMatchObject([{ Failure: "No model.", Shown: false }]);
    await app.changed("all");
    expect(app.server.device.Guides).toHaveLength(1);
    await app.front();
    expect(app.say()).toContain("Could not write a review guide");
    expect(app.say()).toContain("No model.");
    expect(app.control("Try again")).toBeDefined();
  });

  it("says why one couldn't start", async () => {
    const app = await shown({
      held: answer(null),
      start: () => {
        throw serverFailure("No.");
      },
    });
    await app.front();
    app.server.takeToasts();
    await app.press("Write guide");
    expect(app.server.takeToasts()).toMatchObject([
      { Kind: "error", Title: "Could not start a review guide" },
    ]);
    expect(app.guide().Watch).toBeNull();
    expect(app.control("Write guide")).toBeDefined();
  });
});

describe("a guide's code", () => {
  it("takes a comment into the review, and keeps an unfinished one between stops", async () => {
    const app = await shown();
    await app.front();
    await app.press("Pick in a.ts");
    const write = (text: string) => {
      const field = app.host.querySelector("textarea")!;
      field.value = text;
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    };
    write("Half a thought");
    await settled();
    flush();
    await app.press("Next stop");
    expect(app.host.querySelector("textarea")).toBeNull();
    await app.press("Previous stop");
    expect(app.host.querySelector("textarea")!.value).toBe("Half a thought");
    await app.press("Add to review");
    expect(app.panel().Written.Lines).toMatchObject([
      { path: "a.ts", body: "Half a thought", position: { newLine: 1 } },
    ]);
    expect(app.guide().Drafts).toEqual({});
  });

  it("goes to the agent with the lines, leaving the guide in front", async () => {
    const app = await shown();
    await app.front();
    await app.press("Ask an agent: Why The panel?");
    expect(app.panel().Tab).toBe("guide");
    const { Draft, Contexts } = app.server.session();
    const records = JSON.stringify(referencedRecords(Draft, Contexts));
    expect(records).toContain("a.ts lines 1-2");
    expect(JSON.stringify(Draft)).toContain("Why The panel?");
  });

  it("opens in the Code tab at the file", async () => {
    const app = await shown();
    await app.front();
    await app.press("Open a.ts in Code");
    expect(app.panel().Tab).toBe("code");
  });
});

describe("a guide's notification", () => {
  it("opens the guide across the whole Pull requests page", async () => {
    const app = await pullsApp({
      commands: {
        reviewGuide: () => answer(guideOf()) as never,
        pullRequestDiff: () =>
          ({ patch: patchOf("a.ts"), truncated: false, nextCursor: null }) as never,
      },
    });
    await app.sendConfig(
      configSnapshot([replayProvider()], {
        ...WIRE_SETTINGS,
        favorites: [],
        reviewGuidesEnabled: true,
      }),
    );
    await app.runtime.dispatch(openGuide, app.envId(), pullReference(1));
    await settled();
    const { Panel } = app.page();
    expect(shownSurface(Panel)).toMatchObject({ Kind: "pullRequest", Panel: { Tab: "guide" } });
    expect(Panel.Maximized).toBe(true);
  });
});
