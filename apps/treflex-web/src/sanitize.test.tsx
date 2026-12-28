import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { describe, expect, it } from "vite-plus/test";

import { Markdown } from "./Markdown";
import { sanitizeFileHtml } from "./sanitize";
import { featureTree, setField } from "./testing/featureTree";

const picture = (sources: string) =>
  `<details><summary>Logo</summary><picture>${sources}<img src="https://x.dev/plain.png" alt="logo"></picture></details>`;

function show(text: string) {
  const { Features, runtime } = featureTree();
  const host = document.createElement("div");
  const dispose = render(
    () => (
      <Features>
        <Markdown text={text} fromUser={false} threadless />
      </Features>
    ),
    host,
  );
  flush();
  const setMode = async (mode: string) => {
    await runtime.dispatch(setField, runtime.state.Environment.Local, "Preferences", {
      AppearanceMode: mode,
    });
    flush();
  };
  return { host, setMode, src: () => host.querySelector("img")!.getAttribute("src"), dispose };
}

it("keeps a titled note's role in a file, and no other role", () => {
  expect(
    sanitizeFileHtml('<blockquote role="note" data-markdown-alert="tip">a</blockquote>'),
  ).toContain('role="note"');
  expect(sanitizeFileHtml('<p role="alert">a</p>')).toBe("<p>a</p>");
});

it("limits an HTML image to the width or height it asks for, and takes both as its shape", () => {
  const styleOf = (size: string) => {
    const page = show(`<details><img src="https://x.dev/a.png" alt="" ${size}></details>`);
    page.host.querySelector("img")!.dispatchEvent(new Event("load"));
    flush();
    const { width, maxWidth, maxHeight, aspectRatio } = page.host.querySelector("img")!.style;
    page.dispose();
    return { width, maxWidth, maxHeight, aspectRatio };
  };
  const none = { width: "", maxWidth: "", maxHeight: "", aspectRatio: "" };
  expect(styleOf('width="48"')).toEqual({ ...none, maxWidth: "min(100%, 30rem, 48px)" });
  expect(styleOf('height="20px"')).toEqual({ ...none, maxHeight: "min(30rem, 20px)" });
  expect(styleOf('width="200" height="100"')).toEqual({
    ...none,
    width: "200px",
    maxWidth: "min(100%, 30rem, 60rem)",
    aspectRatio: "200 / 100",
  });
  expect(styleOf('width="50%" height="0"')).toEqual(none);
});

describe("a <picture>", () => {
  it("shows the image for the theme, and follows a change without redrawing the text", async () => {
    const page = show(
      picture(
        '<source media="(prefers-color-scheme: dark)" srcset="https://x.dev/dark.png 1x, https://x.dev/big.png 2x">',
      ),
    );
    expect(page.src()).toBe("https://x.dev/dark.png");
    const details = page.host.querySelector("details")!;
    details.open = true;
    await page.setMode("light");
    expect(page.src()).toBe("https://x.dev/plain.png");
    await page.setMode("dark");
    expect(page.src()).toBe("https://x.dev/dark.png");
    expect(page.host.querySelector("details")).toBe(details);
    expect(details.open).toBe(true);
    page.dispose();
  });

  it("ignores sources for anything else, and addresses an image can't have", () => {
    for (const source of [
      '<source media="(min-width: 1px)" srcset="https://x.dev/wide.png">',
      '<source media="(prefers-color-scheme: light)" srcset="https://x.dev/light.png">',
      '<source media="(prefers-color-scheme: dark)" srcset="javascript:alert(1)">',
    ]) {
      const page = show(picture(source));
      expect(page.src()).toBe("https://x.dev/plain.png");
      page.dispose();
    }
  });
});
