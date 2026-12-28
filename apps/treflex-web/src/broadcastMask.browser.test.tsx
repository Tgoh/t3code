import { Editor } from "@tiptap/core";
import { Document } from "@tiptap/extension-document";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Text } from "@tiptap/extension-text";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import { setBroadcastMask } from "./broadcastMask";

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

  setBroadcastMask(false);
  expect(CSS.highlights.has("broadcast")).toBe(false);
  expect(document.adoptedStyleSheets).toEqual([]);
  expect(getComputedStyle(name).visibility).toBe("visible");
  expect(document.querySelector("[data-broadcast-mask], [data-broadcast-highlight]")).toBeNull();
});
