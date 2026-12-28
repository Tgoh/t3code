import { Editor } from "@tiptap/core";
import { Document } from "@tiptap/extension-document";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Text } from "@tiptap/extension-text";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import { setBroadcastMask } from "./broadcastMask";
import { threadNotifier } from "./Infrastructure/notifications";
import { applyThemeCss } from "./stockFiles";

beforeEach(() => setBroadcastMask(true));
afterEach(() => {
  setBroadcastMask(false);
  document.body.replaceChildren();
});

const masked = () =>
  Array.from(CSS.highlights.get("broadcast") ?? [], (range) =>
    range.startContainer.textContent?.slice(range.startOffset, range.endOffset),
  );
const expectMasked = (...expected: string[]) =>
  vi.waitFor(() => expect(masked()).toEqual(expected));

it("masks text as it streams in, split across spans or in a shadow root, and leaves the text itself alone", async () => {
  const message = document.createElement("p");
  message.textContent = "Contact demo@example.org";
  document.body.append(message);
  await expectMasked("demo@example.org");

  const streamed = document.createTextNode(" at 192.0.2.1");
  message.append(streamed);
  await expectMasked("demo@example.org", "192.0.2.1");
  streamed.data = " sk-ant-api03-fakeSecret";
  await expectMasked("demo@example.org", "sk-ant-api03-fakeSecret");
  expect(message.textContent).toBe("Contact demo@example.org sk-ant-api03-fakeSecret");

  const suffix = document.createElement("strong");
  suffix.textContent = "example.org";
  message.replaceChildren("demo@", suffix);
  await expectMasked("demo@", "example.org");

  const code = document.createElement("div");
  const shadow = code.attachShadow({ mode: "open" });
  shadow.innerHTML = "<div data-line><span>file@</span><span>example.org</span></div>";
  message.replaceWith(code);
  await expectMasked("file@", "example.org");
  shadow.textContent = "public";
  await expectMasked();
});

it("masks a detail that runs into the next box's text in a list row", async () => {
  document.body.innerHTML =
    "<ul><li><div>Mail demo@example.org about 192.0.2.7</div><div>11m</div></li>" +
    "<li><div>Keys</div><div>sk-ant-fakefakefake</div></li></ul>";
  await expectMasked("demo@example.org", "192.0.2.7", "sk-ant-fakefakefake");
});

it("masks a detail from its first readable part, while the rest is still streaming in", async () => {
  const message = document.createElement("p");
  const streamed = document.createTextNode("");
  message.append(streamed);
  document.body.append(message);
  const steps = [
    ["Write to demo@", "demo@"],
    ["Write to demo@exam", "demo@exam"],
    ["Write to demo@example.org", "demo@example.org"],
    ["Connect to 192.0.2.", "192.0.2."],
    ["Use sk-ant", "sk-ant"],
    ["Set password: fak", "password: fak"],
  ] as const;
  for (const [text, hidden] of steps) {
    streamed.data = text;
    await expectMasked(hidden);
  }
  for (const text of ["Version 1.2.3", "Ask @reviewer", "The token count is 12"]) {
    streamed.data = text;
    await expectMasked();
  }
});

it("takes the details out of a desktop notification, which the mask can't cover", () => {
  const shown: Array<[string, string | undefined]> = [];
  vi.stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor(title: string, options: NotificationOptions) {
        shown.push([title, options.body]);
      }
      addEventListener() {}
      close() {}
    },
  );
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const stop = new AbortController();
  onTestFinished(() => {
    stop.abort();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  let methods: Record<string, (ctx: unknown, ...args: unknown[]) => void> = {};
  threadNotifier(
    {} as never,
    {
      signal: stop.signal,
      emit: async () => {},
      methods: (given: typeof methods) => {
        methods = given;
      },
    } as never,
  );
  const show = () =>
    methods.show!(
      {},
      {
        ThreadId: "t-1",
        Kind: "completion",
        Status: "completion",
        Title: "Mail demo@example.org",
        Body: "Moved 192.0.2.1 over",
        Tag: "t-1",
        InApp: false,
        Viewing: false,
      },
    );
  methods.setMode!({}, "notifications", false, false);
  show();
  setBroadcastMask(false);
  show();
  expect(shown).toEqual([
    ["Mail •••", "Moved ••• over"],
    ["Mail demo@example.org", "Moved 192.0.2.1 over"],
  ]);
});

it("masks a field while its value is sensitive", async () => {
  const field = document.createElement("input");
  document.body.append(field);
  const type = (value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  type("demo@example.org");
  await vi.waitFor(() => expect(field.hasAttribute("data-broadcast-mask")).toBe(true));
  type("public");
  await vi.waitFor(() => expect(field.hasAttribute("data-broadcast-mask")).toBe(false));
});

it("stays hidden under a theme whose CSS restyles what's hidden", async () => {
  onTestFinished(() => applyThemeCss(""));
  applyThemeCss(`
    #page p { text-shadow: 20px 0 red !important; }
    #page p::highlight(broadcast) { color: red !important; background: none !important; }
    #page b { visibility: visible !important; }
    #page input { -webkit-text-security: none !important; }
  `);
  document.body.innerHTML =
    '<div id="page"><p>demo@example.org</p><p>public</p>' +
    "<b data-broadcast-private>Tablet</b><input data-broadcast-field></div>";
  await expectMasked("demo@example.org");
  const styleOf = (selector: string, pseudo?: string) =>
    getComputedStyle(document.querySelector(selector)!, pseudo);
  expect(styleOf("p").textShadow).toBe("none");
  expect(styleOf("p:nth-of-type(2)").textShadow).toContain("20px");
  expect(styleOf("p", "::highlight(broadcast)").color).toBe("rgba(0, 0, 0, 0)");
  expect(styleOf("p", "::highlight(broadcast)").backgroundColor).toBe("rgb(128, 128, 128)");
  expect(styleOf("b").visibility).toBe("hidden");
  expect(styleOf("input").getPropertyValue("-webkit-text-security")).toBe("disc");
});

it("masks a rich text editor's text without making the editor redraw it", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const editor = new Editor({
    element: host,
    extensions: [Document, Paragraph, Text],
    content: "<p>ping admin@example.org</p>",
  });
  onTestFinished(() => editor.destroy());
  const paragraph = host.querySelector("p");
  let redraws = 0;
  const observer = new MutationObserver(() => {
    redraws += 1;
    // A redraw the mask answers with another change never ends, and would freeze the tests.
    if (redraws > 20) setBroadcastMask(false);
  });
  observer.observe(host, { childList: true, subtree: true });
  onTestFinished(() => observer.disconnect());

  await expectMasked("admin@example.org");
  await new Promise(requestAnimationFrame);
  expect(redraws).toBe(0);
  expect(host.querySelector("p")).toBe(paragraph);
});

it("leaves nothing on the page once it's off", async () => {
  document.body.innerHTML =
    '<p>demo@example.org</p><input value="192.0.2.1"><b data-broadcast-private>Tablet</b>';
  await expectMasked("demo@example.org");
  const name = document.querySelector("b")!;
  expect(getComputedStyle(name).visibility).toBe("hidden");

  const sheets = document.adoptedStyleSheets.length;
  setBroadcastMask(false);
  expect(CSS.highlights.has("broadcast")).toBe(false);
  expect(document.adoptedStyleSheets).toHaveLength(sheets - 1);
  expect(getComputedStyle(name).visibility).toBe("visible");
  expect(document.querySelector("[data-broadcast-mask], [data-broadcast-highlight]")).toBeNull();
});
