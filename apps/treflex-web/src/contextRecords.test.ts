import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { referencedRecords, titleText, withLabels, withRecord } from "./contextRecords";
import type { IStartTurn } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import type { IStashEntry } from "./Infrastructure/stashMemory";
import { restoreStash, stashDraft } from "./Stash";
import { chipOf, commentOn } from "./testing/comments";
import { connect, copy, type IEffectStubs, type IStoredDrafts } from "./testing/server";
import { THREAD_ID } from "./testing/threadFixture";
import { addContextRecord, markFileRead, send, setDraft } from "./ThreadSession";

const ONE = commentOn("review-comment_1");
const TWO = commentOn("review-comment_2");

describe("records and their chips", () => {
  it("puts a chip where it was asked, spaced from the words around it", () => {
    expect(withRecord("fix this", 3, ONE)).toEqual({
      Text: `fix ${chipOf(ONE)} this`,
      Cursor: `fix ${chipOf(ONE)} `.length,
    });
    expect(withRecord("", 0, ONE).Text).toBe(`${chipOf(ONE)} `);
  });

  it("puts a chip after the text when the place asked for is in a code block", () => {
    const { Text, Cursor } = withRecord("see\n```\ncode\n```", 9, ONE);
    expect(Text).toBe(`see\n\`\`\`\ncode\n\`\`\`\n\n${chipOf(ONE)} `);
    expect(Cursor).toBe(Text.length);
  });

  it("counts only the records whose chips are in the text", () => {
    expect(referencedRecords(`a ${chipOf(TWO)}`, [ONE, TWO])).toEqual([TWO]);
    expect(referencedRecords(`\`\`\`\n${chipOf(ONE)}\n\`\`\``, [ONE])).toEqual([]);
  });

  it("names a comment-only message after its comment, and others by their words", () => {
    expect(titleText(`${chipOf(ONE)} `, [ONE])).toBe("Review: a.ts L4 to L5");
    expect(titleText(`fix ${chipOf(ONE)}`, [ONE])).toBe("fix a.ts L4 to L5");
    expect(withLabels(`fix ${chipOf(ONE)}`)).toBe("fix a.ts L4 to L5");
  });
});

describe("a draft's records", () => {
  async function drafting(commands: IEffectStubs = {}, stored?: IStoredDrafts) {
    const sent: IStartTurn[] = [];
    let stash: IStashEntry[] = [];
    const server = await connect({
      ...(stored === undefined ? {} : { stored }),
      commands: {
        startTurn: (turn: IStartTurn) => void sent.push(copy(turn)),
        storedStash: () => copy(stash),
        addToStash: ({ Entry }) => {
          stash = [copy(Entry), ...stash];
          return "kept";
        },
        takeFromStash: ({ Id }) => {
          const taken = stash.find((entry) => entry.Id === Id) ?? null;
          stash = stash.filter((entry) => entry !== taken);
          return copy(taken);
        },
        ...commands,
      },
      resources: {
        methods: {
          "Composer/Files": {
            stored: () => [],
            forget: () => {},
            stash: () => ({ Refused: null, Files: [], Oversized: [], Unreadable: [] }),
            unstash: () => ({ Picked: [], Expired: [], Unreadable: [], Skipped: [] }),
          },
        },
      },
    });
    await server.open();
    const { runtime } = server;
    return {
      server,
      sent,
      stash: () => stash,
      add: (record = ONE) => runtime.dispatch(addContextRecord, server.sessionId(), record),
      write: (text: string) => runtime.dispatch(setDraft, server.sessionId(), text),
      post: () => runtime.dispatch(send, server.sessionId()),
      keep: () => runtime.dispatch(stashDraft, server.envId(), THREAD_ID),
      read: (phase: "begin" | "end") => runtime.dispatch(markFileRead, server.sessionId(), phase),
    };
  }
  const context = (...records: unknown[]) => ({ version: 1, records });

  it("sends a message that is only a comment, with its record", async () => {
    const at = await drafting();
    await at.add();
    expect(at.server.session().Draft).toBe(`${chipOf(ONE)} `);
    await at.post();
    expect(at.sent).toMatchObject([{ Text: chipOf(ONE), Context: context(ONE) }]);
    expect(at.server.session().Draft).toBe("");
    await at.write("next");
    await at.post();
    expect(at.sent[1]).not.toHaveProperty("Context");
  });

  it("adds a chip at the message box's caret when it's on screen", async () => {
    const at = await drafting({ composerCaret: () => ({ Text: "fix  now", At: 4 }) });
    await at.write("fix  now");
    await at.add();
    expect(at.server.session().Draft).toBe(`fix ${chipOf(ONE)} now`);
  });

  it("leaves out a removed chip's record, and sends it again once the chip is back", async () => {
    const at = await drafting();
    await at.add();
    await at.add(TWO);
    const both = at.server.session().Draft;
    await at.write(`${chipOf(TWO)} `);
    expect(at.server.stored.Drafts.get(THREAD_ID)?.Contexts).toEqual([TWO]);
    await at.write(both);
    await at.post();
    expect(at.sent[0]?.Context).toEqual(context(ONE, TWO));
  });

  it("is there for an undo of the last send or stash, and gone once the next message leaves", async () => {
    const at = await drafting();
    const held = () => at.server.session().Contexts.map((record) => record.contextId);
    await at.add();
    await at.add(TWO);
    const both = at.server.session().Draft;
    await at.write(chipOf(ONE));
    await at.post();
    expect(held()).toEqual([ONE.contextId, TWO.contextId]);
    await at.write(both);
    await at.post();
    expect(at.sent[1]?.Context).toEqual(context(ONE, TWO));
    expect(held()).toEqual([ONE.contextId, TWO.contextId]);
    await at.write("next");
    await at.keep();
    await settled();
    expect(held()).toEqual([]);
  });

  it("comes back with the draft after a reload", async () => {
    const stored: IStoredDrafts = { Drafts: new Map(), Files: new Map() };
    const before = await drafting({}, stored);
    await before.add();
    const after = await drafting({}, stored);
    await after.post();
    expect(after.sent[0]?.Context).toEqual(context(ONE));
  });

  it("stays for a retry when the send fails", async () => {
    let failed = false;
    const sent: IStartTurn[] = [];
    const at = await drafting({
      startTurn: (turn: IStartTurn) => {
        sent.push(copy(turn));
        if (!failed) {
          failed = true;
          throw serverFailure("no");
        }
      },
    });
    await at.add();
    await at.post();
    expect(at.server.session()).toMatchObject({ Draft: `${chipOf(ONE)} `, SendError: "no" });
    await at.post();
    expect(sent.map((turn) => turn.Context)).toEqual([context(ONE), context(ONE)]);
  });

  it("goes into the stash with the message and comes back with it", async () => {
    const at = await drafting();
    await at.add();
    await at.keep();
    await settled();
    expect(at.server.session().Draft).toBe("");
    const [entry] = at.stash();
    expect(entry?.Contexts).toEqual([ONE]);
    const other = await drafting({
      storedStash: () => [entry!],
      takeFromStash: () => copy(entry!),
    });
    await other.server.runtime.dispatch(restoreStash, other.server.envId(), THREAD_ID, entry!.Id);
    await settled();
    await other.post();
    expect(other.sent[0]?.Context).toEqual(context(ONE));
  });

  it("neither sends nor stashes while a file for the draft is being read", async () => {
    const at = await drafting();
    await at.write("with a file");
    await at.read("begin");
    await at.post();
    await at.keep();
    await settled();
    expect([at.sent, at.stash()]).toEqual([[], []]);
    expect(at.server.takeToasts()).toMatchObject([
      { Title: "Still bringing attached context into this message." },
      { Title: "Still bringing attached context into this message." },
    ]);
    await at.read("end");
    await at.post();
    expect(at.sent).toHaveLength(1);
  });
});
