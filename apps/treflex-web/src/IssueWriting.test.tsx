import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import Dictation from "./Dictation";
import Environment from "./Environment";
import type { IIssueDraft } from "./Infrastructure/issueDrafts";
import { serverFailure } from "./Infrastructure/serverError";
import { IssuePanel } from "./IssuePanel";
import { openIssue } from "./LinkedIssues";
import OpenThread from "./OpenThread";
import { issuesOf } from "./RightPanel";
import { ISSUE_DETAIL, ISSUE_REFERENCE } from "./testing/issue";
import { connect } from "./testing/server";
import { THREAD_ID } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

const COMMENT = "Add a comment";

const refused = () => {
  throw serverFailure("No.");
};

const calm = async () => {
  flush();
  await settled();
  flush();
};

async function shown({
  detail = () => ISSUE_DETAIL,
  writes = {},
}: {
  detail?: () => object;
  /** The effects that change it on its tracker. One left out fails the test that runs it. */
  writes?: Record<string, (effect: never) => unknown>;
} = {}) {
  const read = vi.fn(detail);
  const server = await connect({
    address: THREAD_ID,
    commands: {
      delay: () => {},
      issueDetail: read,
      issueLinkedThreads: () => [],
      ...writes,
    } as never,
  });
  await server.runtime.dispatch(
    openIssue,
    server.sessionId(),
    ISSUE_REFERENCE,
    ISSUE_DETAIL.url,
    "#7",
  );
  await settled();
  const panel = () => issuesOf(server.session().Panels.Right)[0]!;
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <OpenThread value={server.thread()}>
              <Dictation value={server.environment().Local.Dictation}>
                <IssuePanel panel={panel()} />
              </Dictation>
            </OpenThread>
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    document.body.innerHTML = "";
  });
  await calm();
  const control = (name: string) =>
    [
      ...document.querySelectorAll<HTMLButtonElement>("button, [role^=menuitem], [role=option]"),
    ].find((held) => (held.getAttribute("aria-label") ?? held.textContent?.trim()) === name);
  const press = async (name: string) => {
    expect(control(name), name).toBeDefined();
    control(name)!.click();
    await calm();
  };
  const field = (name: string) => {
    const found = document.querySelector<HTMLTextAreaElement>(`[aria-label="${name}"]`);
    expect(found, name).not.toBeNull();
    return found!;
  };
  const type = async (name: string, text: string) => {
    field(name).focus();
    field(name).value = text;
    field(name).dispatchEvent(new InputEvent("input", { bubbles: true }));
    await calm();
  };
  const key = async (name: string, init: KeyboardEventInit) => {
    field(name).dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
    await calm();
  };
  return { server, host, panel, read, control, press, field, type, key };
}

describe("commenting on an issue", () => {
  it("sends what's written, empties the field and reads the issue again", async () => {
    const send = vi.fn();
    const app = await shown({ writes: { commentOnIssue: send } });
    expect(app.control("Comment")).toHaveProperty("disabled", true);
    await app.type(COMMENT, "Me too");
    await app.key(COMMENT, { key: "Enter", ctrlKey: true });
    expect(send.mock.calls.map(([effect]) => effect.Input)).toEqual([{ body: "Me too" }]);
    expect(app.field(COMMENT).value).toBe("");
    expect(app.read).toHaveBeenCalledTimes(2);
  });

  it("keeps what's written when the tracker refuses it", async () => {
    const app = await shown({ writes: { commentOnIssue: refused } });
    await app.type(COMMENT, "Me too");
    await app.press("Comment");
    expect(app.field(COMMENT)).toMatchObject({ value: "Me too", disabled: false });
    expect(app.server.takeToasts()).toMatchObject([
      { Title: "The comment could not be posted", Description: "No." },
    ]);
  });

  it("writes an internal note until a reply to the customer is picked, and again after", async () => {
    const send = vi.fn();
    const app = await shown({
      detail: () => ({ ...ISSUE_DETAIL, commentAudiences: true }),
      writes: { commentOnIssue: send },
    });
    await app.type(COMMENT, "One");
    await app.press("Comment");
    await app.press("Internal note");
    await app.press("Reply to customer");
    await app.type(COMMENT, "Two");
    await app.press("Comment");
    expect(send.mock.calls.map(([effect]) => effect.Input)).toEqual([
      { body: "One", audience: "internal" },
      { body: "Two", audience: "public" },
    ]);
    expect(app.panel().Written.Audience).toBe("internal");
  });

  it("keeps what's written for the next time the issue is shown", async () => {
    const drafts = new Map<string, IIssueDraft>();
    const writes = {
      storedIssueDraft: ({ Key }: { Key: string }) => drafts.get(Key) ?? null,
      storeIssueDraft: ({ Key, Draft }: { Key: string; Draft: IIssueDraft }) =>
        void drafts.set(Key, { ...Draft }),
    } as never;
    await (await shown({ writes })).type(COMMENT, "Half a thought");
    expect((await shown({ writes })).panel().Written.Comment).toBe("Half a thought");
  });

  it("says why the viewer can't comment", async () => {
    const app = await shown({ detail: () => ({ ...ISSUE_DETAIL, writable: false }) });
    expect(app.field(COMMENT)).toHaveProperty("disabled", true);
    expect(app.field(COMMENT).placeholder).toContain("read-only here");
    expect(app.control("Issue state, Open")).toBeUndefined();
    expect(app.control("Edit title")).toBeUndefined();
  });
});

describe("changing an issue", () => {
  it("closes it from the state menu", async () => {
    let state = ISSUE_DETAIL.state;
    const app = await shown({
      detail: () => ({ ...ISSUE_DETAIL, state }),
      writes: {
        moveIssue: ({ State }: { State: string }) => {
          state = ISSUE_DETAIL.states.find((held) => held.name === State)!;
        },
      } as never,
    });
    await app.press("Issue state, Open");
    await app.press("Closed");
    expect(app.control("Issue state, Closed")).toHaveProperty("disabled", false);
  });

  it("keeps the title typed when it's refused, then saves it and gives the focus back", async () => {
    let title = ISSUE_DETAIL.title;
    let refuse = true;
    const app = await shown({
      detail: () => ({ ...ISSUE_DETAIL, title }),
      writes: {
        updateIssue: ({ Input }: { Input: { title: string } }) => {
          if (refuse) refused();
          title = Input.title;
        },
      } as never,
    });
    await app.press("Edit title");
    await app.type("Issue title", " Broken again ");
    await app.press("Save");
    expect(app.field("Issue title").value).toBe("Broken again");
    expect(app.server.takeToasts()).toMatchObject([{ Title: "The issue could not be updated" }]);
    refuse = false;
    await app.press("Save");
    expect(app.host.querySelector("h2")?.textContent).toBe("Broken again");
    expect(document.activeElement).toBe(app.control("Edit title"));
  });

  it("drops a title on Escape, and gives the focus back", async () => {
    const app = await shown();
    await app.press("Edit title");
    await app.type("Issue title", "Never mind");
    await app.key("Issue title", { key: "Escape" });
    expect(app.host.querySelector("h2")?.textContent).toBe(ISSUE_DETAIL.title);
    expect(document.activeElement).toBe(app.control("Edit title"));
  });

  it("saves an empty description", async () => {
    const update = vi.fn();
    const app = await shown({ writes: { updateIssue: update } });
    await app.press("Edit description");
    await app.type("Issue description", "");
    await app.press("Save");
    expect(update.mock.calls.map(([effect]) => effect.Input)).toEqual([{ body: "" }]);
    expect(app.panel().Edits).toEqual({});
  });

  it("writes every label once, when the picker closes", async () => {
    const update = vi.fn();
    const label = (name: string) => ({ name, color: "ff0000", description: null });
    const app = await shown({
      detail: () => ({ ...ISSUE_DETAIL, labels: [{ name: "bug", color: "ff0000" }] }),
      writes: {
        updateIssue: update,
        issueCandidates: () => ({
          labels: [label("bug"), label("docs"), label("web")],
          assignees: [],
          truncated: false,
        }),
      },
    });
    const pick = async (name: string) => {
      [...document.querySelectorAll<HTMLElement>("[role^=menuitem], [role=option]")]
        .find((held) => held.textContent?.includes(name))!
        .click();
      await calm();
    };
    await app.press("Change labels");
    await pick("bug");
    await pick("docs");
    await pick("web");
    expect(update).not.toHaveBeenCalled();
    await app.press("Change labels");
    expect(update.mock.calls.map(([effect]) => effect.Input)).toEqual([
      { labels: ["docs", "web"] },
    ]);
  });
});

describe("reacting to an issue", () => {
  const reaction = (count: number, viewerHasReacted: boolean) => ({
    content: "heart",
    count,
    viewerHasReacted,
    actors: [],
  });

  it("counts a reaction at once, and takes it off again when it's refused", async () => {
    let refuse!: () => void;
    const react = vi.fn(
      (_effect: { Input: unknown }) =>
        new Promise<void>((_, reject) => {
          refuse = () => reject(serverFailure("No."));
        }),
    );
    const app = await shown({
      detail: () => ({ ...ISSUE_DETAIL, reactions: [reaction(1, false)] }),
      writes: { reactOnIssue: react as never },
    });
    const chip = () => app.host.querySelector<HTMLElement>("button[aria-pressed]")!;
    chip().click();
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    flush();
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(react.mock.calls[0]![0].Input).toEqual({ content: "heart", reacted: true });
    refuse();
    await calm();
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    expect(app.server.takeToasts()).toMatchObject([{ Title: "The reaction could not be saved" }]);
  });

  it("names the comment reacted to", async () => {
    const react = vi.fn();
    const app = await shown({
      detail: () => ({
        ...ISSUE_DETAIL,
        comments: [
          {
            id: "c1",
            author: { login: "ana", avatarUrl: null },
            body: "Same here",
            createdAt: ISSUE_DETAIL.createdAt,
            url: null,
            reactions: [reaction(1, true)],
          },
        ],
        commentCount: 1,
      }),
      writes: { reactOnIssue: react },
    });
    app.host.querySelector<HTMLElement>("button[aria-pressed]")!.click();
    await calm();
    expect(react.mock.calls[0]![0].Input).toEqual({
      content: "heart",
      reacted: false,
      subjectId: "c1",
    });
  });
});
