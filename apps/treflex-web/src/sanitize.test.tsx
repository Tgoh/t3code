import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { describe, expect, it } from "vite-plus/test";

import { Markdown } from "./Markdown";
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
