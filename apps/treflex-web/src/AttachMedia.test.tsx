import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { implementation } from "treflex";
import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";

import { MediaAttaching } from "./AttachMedia";
import { ATTACH_TO_COMPOSER_EVENT, type IAttachToComposer } from "./composerFocus";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { Markdown, ViewedImage } from "./Markdown";
import { featureTree } from "./testing/featureTree";

beforeAll(() => {
  // jsdom has no modal dialogs or animations.
  Element.prototype.getAnimations = () => [];
  HTMLDialogElement.prototype.show = HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
});

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const find = (selector: string) => document.body.querySelector<HTMLElement>(selector);
const button = () => find("[aria-label='Add to chat']");
const viewer = () => find("[aria-label^='Close '][aria-label$=' preview']");

/** What a thread shows, with a message box that takes the files it's given. */
function mount(shown: "tool" | "web", offered = true) {
  const sign = () => ({ Url: "https://host/signed", ExpiresAt: Number.MAX_SAFE_INTEGER });
  const { Features } = featureTree({}, { implementations: [implementation(assetUrlEffect, sign)] });
  const taken: { thread: string; file: Promise<File> }[] = [];
  const take = (event: Event) => {
    const request = (event as CustomEvent<IAttachToComposer>).detail;
    const file = request.Read();
    taken.push({ thread: request.ThreadId, file });
    request.Taken = file.then(
      () => true,
      () => false,
    );
  };
  window.addEventListener(ATTACH_TO_COMPOSER_EVENT, take);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <Features>
        <MediaAttaching value={() => offered}>
          {shown === "tool" ? (
            <ViewedImage
              resource={{ _tag: "media-file", threadId: "thread-1", path: "/w/shot.png" } as never}
              fragment=""
              alt="Tool output image"
              size="detail"
            />
          ) : (
            <Markdown text="[clip](https://site.example/a%20clip.mp4?x=1)" fromUser={false} />
          )}
        </MediaAttaching>
      </Features>
    ),
    host,
  );
  disposers.push(dispose, () => window.removeEventListener(ATTACH_TO_COMPOSER_EVENT, take));
  flush();
  return taken;
}

async function enlarge(selector: string) {
  await vi.waitFor(() => expect(find(selector)).not.toBeNull());
  find(selector)!.click();
  flush();
  await vi.waitFor(() => expect(viewer()).not.toBeNull());
}

it("adds an enlarged image under its file's name and real type, and leaves the viewer open", async () => {
  const fetched = vi.fn(async (_url: string) => new Response(PNG));
  vi.stubGlobal("fetch", fetched);
  const taken = mount("tool");
  await enlarge("img[role='button']");
  button()!.click();
  flush();
  expect(button()!.getAttribute("aria-disabled")).toBe("true");
  button()!.click();
  flush();
  expect(taken).toHaveLength(1);
  expect(taken[0]!.thread).toBe("thread-1");
  const file = await taken[0]!.file;
  expect([file.name, file.type, file.size]).toEqual(["shot.png", "image/png", PNG.length]);
  expect(fetched).toHaveBeenCalledExactlyOnceWith("https://host/signed");
  await vi.waitFor(() => expect(button()!.getAttribute("aria-disabled")).not.toBe("true"));
  expect(viewer()).not.toBeNull();
});

it("still adds the image when the viewer is closed straight after", async () => {
  vi.stubGlobal("fetch", async () => new Response(PNG));
  const taken = mount("tool");
  await enlarge("img[role='button']");
  button()!.click();
  viewer()!.click();
  flush();
  await vi.waitFor(() => expect(viewer()).toBeNull());
  expect((await taken[0]!.file).name).toBe("shot.png");
});

it("names a web video by its address, and says why one can't be read", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  const taken = mount("web");
  await enlarge("a[href^='https://site.example']");
  button()!.click();
  await expect(taken[0]!.file).rejects.toThrow("The host may block browser access (CORS)");

  vi.stubGlobal(
    "fetch",
    async () => new Response("video", { headers: { "content-type": "video/mp4" } }),
  );
  await vi.waitFor(() => expect(button()!.getAttribute("aria-disabled")).not.toBe("true"));
  button()!.click();
  const file = await taken[1]!.file;
  expect([file.name, file.type]).toEqual(["a clip.mp4", "video/mp4"]);
});

it("isn't offered where nothing can take the file", async () => {
  mount("tool", false);
  await enlarge("img[role='button']");
  expect(button()).toBeNull();
});
