import { render } from "@solidjs/web";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import { createSignal, flush } from "solid-js";
import { implementation } from "treflex";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { clockNowEffect } from "./Infrastructure/preferences";
import { serverFailure } from "./Infrastructure/serverError";
import { Markdown } from "./Markdown";
import { featureTree, setField } from "./testing/featureTree";
import { NO_THEMES } from "./themes";

vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => "/repo" }));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function picture(color: string, width = 60, height = 40): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
  return canvas.toDataURL();
}

const RED = picture("red");
const BLUE = picture("blue");
const SOUND = URL.createObjectURL(
  new Blob([encodeSpeechWav(new Float32Array(16_000))], { type: "audio/wav" }),
);

function show(
  text: string,
  options: {
    Sign?: (path: string) => { Url: string; FileRevision?: string };
    Environment?: Record<string, unknown>;
  } = {},
) {
  const asked: string[] = [];
  const sign = ({ Resource: resource }: { Resource: { path?: string } }) => {
    asked.push(resource.path ?? "");
    if (options.Sign === undefined) throw serverFailure("gone");
    return { ExpiresAt: Number.MAX_SAFE_INTEGER, ...options.Sign(resource.path ?? "") };
  };
  const { Features, runtime } = featureTree(
    {
      Thread: { Thread: { id: "thread-1", projectId: "p", worktreePath: null } },
      ...(options.Environment === undefined ? {} : { Environment: options.Environment }),
    },
    {
      implementations: [
        implementation(assetUrlEffect, sign as never),
        implementation(clockNowEffect, () => 0),
      ],
    },
  );
  const [shown, setShown] = createSignal(text);
  const host = document.body.appendChild(document.createElement("div"));
  host.style.width = "600px";
  cleanups.push(
    render(
      () => (
        <Features>
          <Markdown text={shown()} fromUser={false} />{" "}
        </Features>
      ),
      host,
    ),
  );
  flush();
  return { host, asked, runtime, setShown };
}

const dialogImage = () => document.querySelector<HTMLImageElement>("dialog img");
const region = () => document.querySelector<HTMLElement>("dialog [role='region']")!;
const menuLabels = () =>
  [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
const preview = (name: string) => page.getByRole("button", { name: `Preview ${name}` });

it("steps through a message's images with the buttons and arrow keys, and round the ends", async () => {
  show(`![one](${RED})\n\ntext ![two](${BLUE}) text\n\n![three](${picture("green")})`);
  await preview("two").click();
  const title = page.getByText(/\(\d\/3\)/);
  await expect.element(title).toHaveTextContent("two (2/3)");
  await page.getByRole("button", { name: "Next media" }).click();
  await expect.element(title).toHaveTextContent("three (3/3)");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(title).toHaveTextContent("one (1/3)");
  expect(dialogImage()!.src).toBe(RED);
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(title).toHaveTextContent("three (3/3)");
});

it("closes on a press beside the image, not on the image or on a drag that ends beside it", async () => {
  show(`![one](${RED})`);
  await preview("one").click();
  await vi.waitFor(() => expect(dialogImage()?.naturalWidth).toBe(60));
  const popup = region().closest<HTMLElement>("[data-slot='dialog-popup']")!;
  const press = (down: Element, up: Element) => {
    down.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    up.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    popup.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    flush();
  };
  press(region(), popup);
  await region().click();
  expect(page.getByRole("button", { name: "Close image preview" }).query()).not.toBeNull();
  press(popup, popup);
  await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
});

it("zooms at a click and with the keyboard, and pans with the arrows while it's zoomed", async () => {
  show(`![wide](${picture("red", 900, 500)}) ![two](${BLUE})`);
  await preview("wide").click();
  // Unlike the bounding box, this leaves out the scale the viewer opens with.
  const width = () => dialogImage()!.offsetWidth;
  await vi.waitFor(() => expect(region().style.width).not.toBe(""));
  const fitted = width();
  region().focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(Math.abs(width() - fitted * 2)).toBeLessThanOrEqual(1));
  const before = region().scrollLeft;
  await userEvent.keyboard("{ArrowRight}");
  await vi.waitFor(() => expect(region().scrollLeft).toBeGreaterThan(before));
  expect(page.getByText("wide (1/2)").query()).not.toBeNull();
  await userEvent.keyboard("0");
  await vi.waitFor(() => expect(width()).toBe(fitted));
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByText("two (2/2)")).toBeInTheDocument();
});

it("offers a workspace image's paths, viewer, save and copy, and copies the relative path", async () => {
  const written = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  show("![shot](out/a.png)", { Sign: () => ({ Url: RED }) });
  await preview("shot").click({ button: "right" });
  await vi.waitFor(() =>
    expect(menuLabels()).toEqual([
      "Copy full path",
      "Copy relative path",
      "Open in file viewer",
      "Save image",
      "Copy image",
    ]),
  );
  await page.getByRole("menuitem", { name: "Copy relative path" }).click();
  expect(written).toHaveBeenCalledExactlyOnceWith("out/a.png");
  await vi.waitFor(() => expect(menuLabels()).toEqual([]));
});

it("copies an image that isn't a PNG as one", async () => {
  const written: ClipboardItem[] = [];
  vi.spyOn(navigator.clipboard, "write").mockImplementation(async (items) => {
    written.push(...items);
    await items[0]!.getType("image/png");
  });
  const svg = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><rect width="30" height="20" fill="red"/></svg>')}`;
  show("![shot](out/a.svg)", { Sign: () => ({ Url: svg }) });
  await preview("shot").click();
  await vi.waitFor(() => expect(dialogImage()?.naturalWidth).toBe(30));
  region().dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }),
  );
  await page.getByRole("menuitem", { name: "Copy image" }).click();
  await vi.waitFor(() => expect(written).toHaveLength(1));
  const copied = await createImageBitmap(await written[0]!.getType("image/png"));
  expect([copied.width, copied.height]).toEqual([30, 20]);
});

it("gives an image in a link the link's menu, not the image's", async () => {
  const { host } = show(`[![badge](${RED})](https://site.example/x)`);
  await vi.waitFor(() => expect(host.querySelector("img")).not.toBeNull());
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  host.querySelector("img")!.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(menuLabels()).toEqual(["Open in system browser", "Copy Link"]));
});

it("shows an image again once the agent rewrites or first writes its file", async () => {
  const files: Record<string, { Url: string; FileRevision: string }> = {
    "/repo/a.png": { Url: RED, FileRevision: "1" },
  };
  const sign = (path: string) => {
    const file = files[path];
    if (file === undefined) throw serverFailure("no such file");
    return file;
  };
  const { host, runtime } = show("![a](a.png)\n\n![b](b.png)", {
    Sign: sign,
    Environment: {
      Local: {
        $Id: "Tree/Local",
        Preferences: { AppearanceMode: "dark" },
        SystemDark: true,
        Themes: NO_THEMES,
        ClientSettings: { wordWrap: false },
        ThreadSessions: { "thread-1": { $Id: "Tree/Open" } },
      },
    },
  });
  await vi.waitFor(() => {
    expect(host.querySelector("img[role='button']")?.getAttribute("src")).toBe(RED);
    expect(host.textContent).toContain("Image unavailable · b");
  });
  const first = host.querySelector("img[role='button']");
  files["/repo/a.png"] = { Url: BLUE, FileRevision: "2" };
  files["/repo/b.png"] = { Url: RED, FileRevision: "1" };
  const open = runtime.state.Environment.Local.ThreadSessions["thread-1"]!;
  await runtime.dispatch(setField, open, "FilesRevision", 1);
  flush();
  await vi.waitFor(() =>
    expect(
      [...host.querySelectorAll("img[role='button']")].map((image) => image.getAttribute("src")),
    ).toEqual([BLUE, RED]),
  );
  expect(host.querySelector("img[role='button']")).toBe(first);
});

it("says to pair again where the connection can't read files, without asking for them", async () => {
  const { host, asked } = show("![a](a.png)\n\n![clip](clip.mp4)", {
    Environment: { Session: { authenticated: true, permissions: [] } },
  });
  await vi.waitFor(() =>
    expect(host.textContent?.match(/Pair again with a new link to view it/g)).toHaveLength(2),
  );
  expect(host.querySelector("button")).toBeNull();
  expect(asked).toEqual([]);
});

it("shows a file an <img> in raw HTML names, at its size, once however often the reply grows", async () => {
  const html = '<details open><summary>S</summary><img src="shots/a.png" alt="shot" width="48">';
  const { host, asked, setShown } = show(`${html}</details>`, { Sign: () => ({ Url: RED }) });
  await expect.element(preview("shot")).toBeVisible();
  const image = host.querySelector<HTMLImageElement>("img[role='button']")!;
  expect(image.style.maxWidth).toBe("min(100%, 30rem, 48px)");
  setShown(`${html}<p>more</p></details>`);
  flush();
  setShown(`${html}<p>more text</p></details>`);
  flush();
  expect(host.textContent).toContain("more text");
  expect(host.querySelector("img[role='button']")).toBe(image);
  expect(asked).toEqual(["/repo/shots/a.png"]);
});

it("plays a workspace sound in place with its name opening it, and a web sound without", async () => {
  const { asked } = show(`![](media/ding.wav)\n\n![gone](${location.origin}/no-such%20sound.mp3)`, {
    Sign: () => ({ Url: SOUND }),
  });
  await expect.element(page.getByRole("button", { name: "Play ding.wav" })).toBeEnabled();
  await expect.element(preview("ding.wav")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Audio unavailable. Retry no-such sound.mp3" }))
    .toBeVisible();
  expect(preview("no-such sound.mp3").query()).toBeNull();
  expect(asked).toEqual(["/repo/media/ding.wav"]);
});

it("does nothing with a hostile <img>", async () => {
  const { host, asked } = show(
    [
      "<div>",
      '<img src="javascript:window.hacked=1" onerror="window.hacked=1" alt="a">',
      '<img src="x.png" onload="window.hacked=1" onclick="window.hacked=1" style="position:fixed" alt="b">',
      '<img data-image-src="/etc/secret.png" alt="c">',
      "</div>",
      "",
      "<script>window.hacked=1</script>",
    ].join("\n"),
    { Sign: () => ({ Url: RED }) },
  );
  await expect.element(preview("b")).toBeVisible();
  await preview("b").click();
  expect((window as { hacked?: number }).hacked).toBeUndefined();
  expect(host.innerHTML).not.toMatch(/javascript:|onerror|onload|position|<script/);
  expect(asked).toEqual(["/repo/x.png"]);
});
