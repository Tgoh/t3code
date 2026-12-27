import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { implementation } from "treflex";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { ATTACH_TO_COMPOSER_EVENT, type IAttachToComposer } from "./composerFocus";
import type { IFilePanel } from "./FilePanel";
import { AttachmentPreview } from "./FilePreviewPanel";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import { featureTree } from "./testing/featureTree";

vi.mock("./diffWorkers", () => ({ diffWorkers: () => undefined }));

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** An attachment's preview, with a message box that takes the file it's given. */
function mount(sign: () => { Url: string; ExpiresAt: number }) {
  const { Features } = featureTree({}, { implementations: [implementation(assetUrlEffect, sign)] });
  const panel = {
    Source: {
      Kind: "attachment",
      Id: "a-1",
      Name: "data.bin",
      MimeType: "application/x-thing",
      SizeBytes: 3,
    },
    Read: null,
  } as unknown as IFilePanel;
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
        <AttachmentPreview panel={panel} />
      </Features>
    ),
    host,
  );
  disposers.push(dispose, () => window.removeEventListener(ATTACH_TO_COMPOSER_EVENT, take));
  flush();
  const button = () => host.querySelector<HTMLButtonElement>("[aria-label='Add to chat']")!;
  return { taken, button };
}

it("adds an attachment to its thread's message under its own name and type", async () => {
  const fetched = vi.fn(async (_url: string) => new Response("abc"));
  vi.stubGlobal("fetch", fetched);
  const at = mount(() => ({ Url: "https://host/a-1", ExpiresAt: Number.MAX_SAFE_INTEGER }));
  at.button().click();
  flush();
  expect(at.button().disabled).toBe(true);
  expect(at.taken).toMatchObject([{ thread: "thread-1" }]);
  const file = await at.taken[0]!.file;
  expect([file.name, file.type, await file.text()]).toEqual([
    "data.bin",
    "application/x-thing",
    "abc",
  ]);
  expect(fetched).toHaveBeenCalledExactlyOnceWith("https://host/a-1");
  await vi.waitFor(() => expect(at.button().disabled).toBe(false));
});

it("gives the message box the reason when an attachment can't be read, and can be tried again", async () => {
  const at = mount(() => {
    throw serverFailure("not connected");
  });
  at.button().click();
  flush();
  await expect(at.taken[0]!.file).rejects.toThrow("Reconnect to the environment and try again.");
  await vi.waitFor(() => expect(at.button().disabled).toBe(false));
});
