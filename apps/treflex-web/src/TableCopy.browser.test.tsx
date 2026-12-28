import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";

import "./index.css";
import { encodeCanvas } from "./encodeCanvas";
import { Markdown } from "./Markdown";
import { featureTree } from "./testing/featureTree";

vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => undefined }));

let dispose = () => {};
afterEach(() => {
  dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function openCopyMenu() {
  const { Features } = featureTree();
  const host = document.createElement("div");
  host.style.width = "500px";
  document.body.append(host);
  dispose = render(
    () => (
      <Features>
        <Markdown text={"| Name | Count |\n| --- | --- |\n| pear | 2 |"} fromUser={false} />
      </Features>
    ),
    host,
  );
  flush();
  host.querySelector<HTMLElement>('[aria-label="Copy table"]')!.click();
  flush();
  const pick = (name: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((item) => item.textContent === name)!
      .click();
  return { host, pick };
}

it("copies a table as a PNG, handing the clipboard its image within the click", async () => {
  const written: ClipboardItem[] = [];
  vi.spyOn(navigator.clipboard, "write").mockImplementation(async (items) => {
    written.push(...items);
    await items[0]!.getType("image/png");
  });
  const { host, pick } = openCopyMenu();
  const table = host.querySelector("table")!.getBoundingClientRect();
  pick("Copy as PNG");
  expect(written).toHaveLength(1);
  const image = await createImageBitmap(await written[0]!.getType("image/png"));
  expect(image.width).toBeGreaterThan(table.width * devicePixelRatio);
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Copied"]')).not.toBeNull());
});

it("copies a table for chat apps as text and HTML", async () => {
  const written: ClipboardItem[] = [];
  vi.spyOn(navigator.clipboard, "write").mockImplementation(async (items) => {
    written.push(...items);
  });
  openCopyMenu().pick("Copy for chat apps");
  await vi.waitFor(() => expect(written).toHaveLength(1));
  const read = async (type: string) => (await written[0]!.getType(type)).text();
  expect(await read("text/plain")).toContain("pear");
  expect(await read("text/html")).toContain("pear");
});

it("draws the PNG on the page when there's no worker to do it", async () => {
  const canvas = new OffscreenCanvas(4, 4);
  canvas.getContext("2d")!.fillRect(0, 0, 4, 4);
  const inWorker = await encodeCanvas(canvas, "srgb", 1, "image/png");
  expect(inWorker?.type).toBe("image/png");
  const failing = [
    function () {
      throw new Error("no workers");
    },
    class extends EventTarget {
      postMessage() {
        this.dispatchEvent(new Event("error"));
      }
      terminate() {}
    },
  ];
  for (const Failing of failing) {
    vi.stubGlobal("Worker", Failing);
    expect((await encodeCanvas(canvas, "srgb", 1, "image/png"))?.size).toBe(inWorker!.size);
  }
});
