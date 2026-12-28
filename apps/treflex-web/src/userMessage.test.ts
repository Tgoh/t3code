import { pastedSecretReference } from "@t3tools/client-runtime/secret-request";
import { describe, expect, it } from "vite-plus/test";

import {
  displayMarkdown,
  displayText,
  guestName,
  type ISentMessage,
  messageFold,
  recordThreadTarget,
  sentAttachmentKind,
  sentSecret,
  steerLabel,
  threadLinkTarget,
} from "./userMessage";

const ENV = "env-here";
const titles: Record<string, string> = { sender: "Delegate: fix sidebar", other: "Other thread" };
const title = (threadId: string) => titles[threadId];

const message = (fields: Partial<ISentMessage>): ISentMessage =>
  ({ text: "hello", createdBy: "user", creationSource: "web", ...fields }) as ISentMessage;

describe("messageFold", () => {
  it("leaves the user's own and T3 Code's messages open", () => {
    expect(messageFold(message({}), ENV, title)).toBeNull();
    expect(
      messageFold(message({ createdBy: "agent", creationSource: "server" }), ENV, title),
    ).toBeNull();
  });

  it("folds another thread's message under its title and first non-empty line", () => {
    const fold = messageFold(
      message({
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: "sender",
        text: "\n  Done: [notes.md](t3-context://v1/file/notes) merged  \nmore",
      } as never),
      ENV,
      title,
    );
    expect(fold).toEqual({
      Kind: "agent",
      Label: "Delegate: fix sidebar",
      Summary: "Done: notes.md merged",
      Sender: {
        Ref: { environmentId: ENV, threadId: "sender" },
        Title: "Delegate: fix sidebar",
        Openable: true,
      },
    });
  });

  it("names an unknown sender Agent, and a linked machine's sender by its sent title", () => {
    const agent = { createdBy: "agent", creationSource: "mcp" } as const;
    expect(
      messageFold(message({ ...agent, senderThreadId: "gone" } as never), ENV, title)?.Label,
    ).toBe("Agent");
    expect(messageFold(message(agent as never), ENV, title)?.Sender).toBeNull();
    expect(
      messageFold(
        message({
          ...agent,
          linkedSender: { environmentId: "env-far", threadId: "t", title: "Far thread" },
        } as never),
        ENV,
        title,
      )?.Sender,
    ).toMatchObject({ Title: "Far thread", Openable: false });
  });

  it("folds an automation to its first line", () => {
    expect(
      messageFold(
        message({ scheduledTaskId: "task", text: "Run the sync\nsteps" } as never),
        ENV,
        title,
      ),
    ).toEqual({
      Kind: "automation",
      Label: "Automation",
      Summary: "Run the sync",
      Sender: null,
      TaskId: "task",
    });
  });

  it("shows a guest's own words and name, unfolded", () => {
    const sent = message({
      text: "Sam says: hi",
      context: {
        version: 1,
        records: [],
        guest: { guestMessageId: "g", name: "Sam", text: "hi" },
      },
    } as never);
    expect(displayText(sent)).toBe("hi");
    expect(guestName(sent)).toBe("Sam");
    expect(messageFold(sent, ENV, title)).toBeNull();
    expect(guestName(message({}))).toBeUndefined();
  });
});

describe("steerLabel", () => {
  it("labels steers only, and an unread one as waiting", () => {
    expect(steerLabel("turn_start", "completed")).toBeNull();
    expect(steerLabel("queued_turn", "completed")).toBeNull();
    expect(steerLabel("steer", "completed")?.Text).toBe("Steer");
    expect(steerLabel("steer", "pending")?.Text).toBe("Steer · waiting to be read");
    expect(steerLabel("promoted_queued_to_steer", "completed")?.Tip).toMatch(/Originally queued/);
  });

  it("leaves a read steer after another unlabelled, but not one that wasn't sent", () => {
    expect(steerLabel("steer", "completed", true)).toBeNull();
    expect(steerLabel("steer", "failed", true)?.Problem).toBe("Not sent");
  });

  it("says a failed message wasn't sent and a stopped steer was cancelled", () => {
    expect(steerLabel("queued_turn", "failed")).toEqual({
      Text: null,
      Problem: "Not sent",
      Tip: null,
    });
    expect(steerLabel("steer", "failed")).toMatchObject({ Text: "Steer", Problem: "Not sent" });
    expect(steerLabel("steer", "cancelled")).toMatchObject({
      Text: "Steer",
      Problem: "Cancelled",
      Tip: expect.stringMatching(/may not have been delivered/),
    });
    expect(steerLabel("turn_start", "cancelled")).toBeNull();
  });
});

describe("messageFold summary", () => {
  it("names a linked file by its file name", () => {
    const fold = messageFold(
      message({
        createdBy: "agent",
        creationSource: "mcp",
        text: "Review [Shell.ts](G:/Work/app/src/Shell.ts) please",
      } as never),
      ENV,
      title,
    );
    expect(fold?.Summary).toBe("Review Shell.ts please");
  });
});

describe("threadLinkTarget", () => {
  it("ignores other links", () => {
    expect(threadLinkTarget("https://example.com", null, ENV, title)).toBeNull();
  });

  it("opens v1, v2 and hosted links to this environment with the current title", () => {
    for (const href of [
      "t3-thread://v1/other",
      `t3-thread://v2/${ENV}/other`,
      `https://app.t3.codes/threads/${ENV}/other`,
    ]) {
      expect(threadLinkTarget(href, "written", ENV, title)).toEqual({
        Ref: { environmentId: ENV, threadId: "other" },
        Title: "Other thread",
        Openable: true,
      });
    }
  });

  it("keeps the written label for a thread the shell doesn't hold", () => {
    expect(threadLinkTarget("t3-thread://v1/old", "Old work", ENV, title)).toMatchObject({
      Title: "Old work",
      Openable: true,
    });
    expect(threadLinkTarget("t3-thread://v1/old", null, ENV, title)).toMatchObject({
      Title: "Thread",
    });
  });

  it("opens a thread route on this client's own origin, and no other site's", () => {
    const origins = ["https://box.tail.ts.net:8443"];
    expect(
      threadLinkTarget(`https://box.tail.ts.net:8443/${ENV}/other`, null, ENV, title, origins),
    ).toMatchObject({ Ref: { environmentId: ENV, threadId: "other" }, Openable: true });
    expect(
      threadLinkTarget(`https://example.com/${ENV}/other`, null, ENV, title, origins),
    ).toBeNull();
    expect(
      threadLinkTarget("https://box.tail.ts.net:8443/settings/x", null, ENV, title, origins),
    ).toBeNull();
  });

  it("names another machine's thread without opening it", () => {
    expect(threadLinkTarget("t3-thread://v2/env-far/x", null, ENV, title)).toEqual({
      Unknown: "Thread on another machine",
    });
  });
});

describe("recordThreadTarget", () => {
  const record = { environmentId: ENV, threadId: "other", title: "Old title" } as never;

  it("prefers the title the thread has now, and opens only this machine's", () => {
    expect(recordThreadTarget(record, ENV, title)).toEqual({
      Ref: { environmentId: ENV, threadId: "other" },
      Title: "Other thread",
      Openable: true,
    });
    expect(recordThreadTarget(record, "env-far", title)).toMatchObject({
      Title: "Old title",
      Openable: false,
    });
  });
});

describe("sentSecret", () => {
  it("links each saved key by its name and gives its own text back, but no typed link", () => {
    const [one, two] = ["ONE", "TWO"].map((name) =>
      pastedSecretReference(name, `/t3/secrets/files/${"0a".repeat(16)}`),
    );
    const held = message({ text: `use ${one} and ${two}` });
    const links = [...displayMarkdown(held).matchAll(/\[(\w+)\]\(([^)]+)\)/g)];
    expect(links.map((link) => [link[1], sentSecret(link[2]!, held)])).toEqual([
      ["ONE", { Name: "ONE", Source: one }],
      ["TWO", { Name: "TWO", Source: two }],
    ]);
    expect(sentSecret(links[0]![2]!, message({ text: "no keys" }))).toBeNull();
    expect(sentSecret("https://example.com", held)).toBeNull();
  });
});

describe("sentAttachmentKind", () => {
  it("shows a type this client doesn't know as unavailable, never as a file to load", () => {
    expect(sentAttachmentKind({ type: "image" })).toBe("image");
    expect(sentAttachmentKind({ type: "file" })).toBe("file");
    expect(sentAttachmentKind({ type: "folder" })).toBe("unavailable");
  });
});
