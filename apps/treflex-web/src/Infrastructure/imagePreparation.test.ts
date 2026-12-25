import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { fileNameForMimeType, prepareImageForAttachment } from "./imagePreparation";

describe("image preparation", () => {
  it("decodes a small image before accepting it, since a truncated file keeps its header", async () => {
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("decode failed");
    });
    onTestFinished(() => void vi.unstubAllGlobals());
    const truncated = new File([new Uint8Array(16)], "shot.gif", { type: "image/gif" });
    expect(await prepareImageForAttachment(truncated, 1024)).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  it("refuses an empty image", async () => {
    const empty = new File([], "shot.png", { type: "image/png" });
    expect(await prepareImageForAttachment(empty, 1024)).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  it("caps a renamed file's name without splitting a surrogate pair", () => {
    const name = fileNameForMimeType(`${"a".repeat(250)}😀😀.heic`, "image/jpeg");
    expect(name).toBe(`${"a".repeat(250)}.jpg`);
    expect(fileNameForMimeType("shot.png", "image/webp")).toBe("shot.webp");
  });
});
