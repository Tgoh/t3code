import { render } from "@solidjs/web";
import { userEvent } from "vite-plus/test/browser";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import ChunkedMarkdown from "./ChunkedMarkdown";
import { AttachmentPreview } from "./FilePreviewPanel";
import "./index.css";
import type { IFilePanel } from "./FilePanel";
import { featureTree } from "./testing/featureTree";

vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => undefined }));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

const LOADING = 10_000;

function mount(view: () => ReturnType<typeof ChunkedMarkdown>) {
  const { Features } = featureTree();
  const host = document.createElement("aside");
  host.style.cssText = "display:flex;flex-direction:column;width:600px;height:400px";
  const outside = document.createElement("button");
  document.body.append(host, outside);
  cleanups.push(render(() => <Features>{view()}</Features>, host));
  flush();
  return { host, outside };
}

const small = (text: string) =>
  mount(() => (
    <AttachmentPreview
      panel={
        {
          Source: {
            Kind: "attachment",
            Id: "a-1",
            Name: "notes.md",
            MimeType: "text/markdown",
            SizeBytes: text.length,
          },
          Read: { Kind: "attachment", Text: text, Truncated: false },
        } as unknown as IFilePanel
      }
    />
  ));
const large = (text: string) =>
  mount(() => (
    <ChunkedMarkdown
      text={text}
      loading={false}
      files={{ Cwd: "/work", BaseDir: "/work/docs" }}
      positionKey={null}
    />
  ));

const status = () => document.querySelector('[role="search"] [role="status"]')?.textContent;
const field = () => document.querySelector<HTMLInputElement>('[role="searchbox"]');
const activeText = () =>
  [...(CSS.highlights.get("t3-file-find-active") ?? [])].map((range) => range.toString());
const painted = () => CSS.highlights.get("t3-file-find")?.size ?? 0;

async function openFind(host: HTMLElement, query: string) {
  const focus = [...host.querySelectorAll<HTMLElement>("[tabindex], button")][0]!;
  focus.focus();
  await userEvent.keyboard("{Control>}f{/Control}");
  await vi.waitFor(() => expect(document.activeElement).toBe(field()));
  await userEvent.keyboard(query);
  return focus;
}
const inView = (host: HTMLElement, element: Element) => {
  const box = element.getBoundingClientRect();
  const view = host.getBoundingClientRect();
  return box.top >= view.top - 1 && box.top < view.bottom;
};
const heading = (text: string) =>
  [...document.querySelectorAll("h1,h2,h3")].filter((element) => element.textContent === text);
const link = (text: string) =>
  [...document.querySelectorAll("a")].find((element) => element.textContent === text)!;

const filler = (count: number) =>
  Array.from({ length: count }, (_, index) => `Paragraph ${index} of plain filler text.\n`).join(
    "\n",
  );

describe("find in rendered Markdown", () => {
  it("counts, steps, wraps, and gives focus back when it closes", async () => {
    const { host } = small("Some **nee**dle\n\n`needle` and\n\nNEEDLE");
    await vi.waitFor(() => expect(host.textContent).toContain("NEEDLE"), LOADING);
    const focus = await openFind(host, "needle");
    await vi.waitFor(() => expect(status()).toBe("1/3"));
    expect(painted()).toBe(3);
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await vi.waitFor(() => expect(status()).toBe("3/3"));
    expect(activeText()).toEqual(["NEEDLE"]);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(status()).toBe("1/3"));
    await userEvent.keyboard("{Escape}");
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(focus);
    expect(painted()).toBe(0);
  });

  it("leaves the shortcut alone while focus is outside the panel", async () => {
    const { host, outside } = small("needle");
    await vi.waitFor(() => expect(host.textContent).toContain("needle"), LOADING);
    outside.focus();
    const event = new KeyboardEvent("keydown", {
      key: "f",
      code: "KeyF",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    outside.dispatchEvent(event);
    flush();
    expect(event.defaultPrevented).toBe(false);
    expect(field()).toBeNull();
  });

  it("passes over a note's title, which isn't in the text", async () => {
    const { host } = small("> [!NOTE]\n> a note here");
    await vi.waitFor(() => expect(host.textContent).toContain("a note here"), LOADING);
    await openFind(host, "note");
    await vi.waitFor(() => expect(status()).toBe("1/1"));
    expect(activeText()).toEqual(["note"]);
  });

  it("opens a closed details for a match inside it", async () => {
    const { host } = small("<details><summary>More</summary>\n\nburied\n\n</details>");
    await vi.waitFor(() => expect(host.querySelector("details")).not.toBeNull(), LOADING);
    await openFind(host, "buried");
    await vi.waitFor(() => expect(host.querySelector("details")!.open).toBe(true));
    expect(status()).toBe("1/1");
  });

  it("counts a large file's far pieces as it would show them, and brings each match in", async () => {
    const far = [
      "Go to [src/needle.ts](../src/needle.ts) or `src/needle.ts`.",
      "",
      "| needle | b |",
      "| --- | --- |",
      "| c | &#110;eedle |",
      "",
      "```js",
      "needle()",
      "```",
      "",
      "<b>needle</b> nee",
      "",
      "dle",
    ].join("\n");
    const { host } = large(`# Top\n\n${filler(3_000)}\n## Far\n\n${far}\n\n${filler(3_000)}`);
    await openFind(host, "needle");
    await vi.waitFor(() => expect(status()).toBe("1/6"));
    await vi.waitFor(() => expect(activeText()).toEqual(["needle"]));
    expect(inView(host, heading("Far")[0]!.nextElementSibling!)).toBe(true);
    // The piece is in the page now, so the count is read from what it shows.
    expect(status()).toBe("1/6");
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await vi.waitFor(() => expect(status()).toBe("6/6"));
  });
});

describe("links within a Markdown file", () => {
  it("goes to a repeated heading, one written in HTML, and a note and back", async () => {
    const { host } = small(
      [
        "[second](#setup-1) and [named](#custom)",
        "",
        "Claim[^1].",
        "",
        "## Setup",
        "",
        filler(40),
        "## Setup",
        "",
        filler(40),
        'Has <a id="custom"></a>*an anchor*',
        "",
        filler(40),
        "[^1]: The note.",
      ].join("\n"),
    );
    await vi.waitFor(() => expect(heading("Setup")).toHaveLength(2), LOADING);
    const address = location.href;
    link("second").click();
    expect(inView(host, heading("Setup")[1]!)).toBe(true);
    link("named").click();
    expect(inView(host, host.querySelector("#user-content-custom")!.parentElement!)).toBe(true);
    host.querySelector<HTMLElement>("[data-footnote-ref]")!.click();
    expect(inView(host, host.querySelector("section[data-footnotes] li")!)).toBe(true);
    host.querySelector<HTMLElement>("[data-footnote-backref]")!.click();
    expect(inView(host, host.querySelector("[data-footnote-ref]")!)).toBe(true);
    expect(location.href).toBe(address);
  });

  it("reaches pieces of a large file that aren't in the page, numbered through the file", async () => {
    const { host } = large(
      [
        "[second](#setup-1)",
        "",
        "First[^a].",
        "",
        "## Setup",
        "",
        filler(2_000),
        "## Setup",
        "",
        "Again[^b] and[^a].",
        "",
        filler(2_000),
        "[^a]: Note a",
        "[^b]: Note b",
      ].join("\n"),
    );
    await vi.waitFor(() => expect(link("second")).toBeDefined());
    expect(heading("Setup")).toHaveLength(1);
    const followed = link("second");
    followed.focus();
    followed.click();
    const second = heading("Setup").at(-1)!;
    await vi.waitFor(() => expect(followed.isConnected).toBe(false));
    expect(host.contains(document.activeElement)).toBe(true);
    expect(second.closest("[data-piece]")).not.toBe(host.querySelector('[data-piece="0"]'));
    expect(inView(host, second)).toBe(true);
    const refs = [...second.closest("[data-piece]")!.querySelectorAll("[data-footnote-ref]")];
    expect(refs.map((ref) => ref.textContent)).toEqual(["2", "1"]);

    (refs[0] as HTMLElement).click();
    const notes = host.querySelectorAll("section[data-footnotes] li");
    expect([...notes].map((note) => note.textContent?.trim())).toEqual(["Note a ↩ ↩2", "Note b ↩"]);
    notes[0]!.querySelectorAll<HTMLElement>("a")[1]!.click();
    const back = [...host.querySelectorAll("#user-content-fnref-1-2")];
    expect(back).toHaveLength(1);
    expect(inView(host, back[0]!)).toBe(true);
  });
});
