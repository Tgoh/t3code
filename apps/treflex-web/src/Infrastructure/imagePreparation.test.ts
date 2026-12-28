import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { fileNameForMimeType, prepareImageForAttachment } from "./imagePreparation";

const png = (width: number, height: number, bytes = 64) => {
  const data = new Uint8Array(bytes);
  const view = new DataView(data.buffer);
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  view.setUint32(8, 13);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([data], "shot.png", { type: "image/png" });
};

/** A browser whose canvas encodes to `encodedBytes`, which throws where the canvas can't be read. */
function stubCanvas(source: { width: number; height: number }, encodedBytes: () => number) {
  const drawn: [number, number][] = [];
  vi.stubGlobal("createImageBitmap", async () => ({ ...source, close() {} }));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return {
          fillRect() {},
          drawImage: () => void drawn.push([this.width, this.height]),
        };
      }
      async convertToBlob({ type }: { type: string }) {
        return new Blob([new Uint8Array(encodedBytes())], { type });
      }
    },
  );
  onTestFinished(() => void vi.unstubAllGlobals());
  return drawn;
}

describe("image preparation", () => {
  it("decodes a small image before accepting it, since a truncated file keeps its header", async () => {
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("decode failed");
    });
    onTestFinished(() => void vi.unstubAllGlobals());
    const truncated = new File([new Uint8Array(16)], "shot.gif", { type: "image/gif" });
    expect(await prepareImageForAttachment(truncated, 1024, true)).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  it("refuses an empty image", async () => {
    const empty = new File([], "shot.png", { type: "image/png" });
    expect(await prepareImageForAttachment(empty, 1024, true)).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  it("scales an image over 2000px, or sends it untouched while resizing is off", async () => {
    const drawn = stubCanvas({ width: 4000, height: 1000 }, () => 10);
    const original = png(4000, 1000);
    const resized = await prepareImageForAttachment(original, 1024, true);
    expect(resized).toMatchObject({ ok: true, file: { size: 10, type: "image/png" } });
    expect(drawn).toEqual([[2000, 500]]);
    expect(await prepareImageForAttachment(original, 1024, false)).toEqual({
      ok: true,
      file: original,
    });
    expect(drawn).toHaveLength(1);
  });

  it("sends the original when scaling it fails", async () => {
    stubCanvas({ width: 4000, height: 1000 }, () => {
      throw new Error("out of memory");
    });
    const original = png(4000, 1000);
    const prepared = await prepareImageForAttachment(original, 1024, true);
    expect(prepared.ok && prepared.file).toBe(original);
  });

  it("compresses an image over the byte limit from its own size down while resizing is off", async () => {
    const drawn = stubCanvas({ width: 4000, height: 1000 }, () => 5000);
    expect(await prepareImageForAttachment(png(4000, 1000, 2048), 1024, false)).toEqual({
      ok: false,
      reason: "too-large",
    });
    expect(drawn.map(([width]) => width)).toEqual([4000, 3000, 2200, 2000, 1500, 1100]);
  });

  it("caps a renamed file's name without splitting a surrogate pair", () => {
    const name = fileNameForMimeType(`${"a".repeat(250)}😀😀.heic`, "image/jpeg");
    expect(name).toBe(`${"a".repeat(250)}.jpg`);
    expect(fileNameForMimeType("shot.png", "image/webp")).toBe("shot.webp");
  });
});
