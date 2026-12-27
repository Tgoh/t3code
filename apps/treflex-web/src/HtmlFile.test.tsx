import { render } from "@solidjs/web";
import { filePreviewRestoreScrollMessage } from "@t3tools/shared/htmlRender";
import { createSignal, flush } from "solid-js";
import { implementation, settled } from "treflex";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import HtmlFile from "./HtmlFile";
import { htmlRenewAt } from "./htmlFrame";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import { featureTree } from "./testing/featureTree";

vi.mock("treflex-solid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("treflex-solid")>()),
  useResource: () => ({ status: () => ({ state: "live", detail: "connected" }) }),
}));

vi.mock("./diffWorkers", () => ({ diffWorkers: () => undefined }));

const SCROLLED = {
  jsonrpc: "2.0",
  method: "t3/notifications/file-preview-scroll",
  params: { x: 0, y: 640 },
};
const RESTORED = {
  jsonrpc: "2.0",
  method: "t3/notifications/file-preview-scroll-restored",
};

function openPage(positionKey: string) {
  const signed = { FileRevision: "r1" as string | null };
  const { Features } = featureTree(
    {},
    {
      implementations: [
        implementation(assetUrlEffect, () => {
          const { FileRevision } = signed;
          if (FileRevision === null) throw serverFailure("gone");
          return {
            Url: `https://host/page?${FileRevision}`,
            ExpiresAt: Number.MAX_SAFE_INTEGER,
            FileRevision,
          };
        }),
      ],
    },
  );
  const [revision, setRevision] = createSignal(0);
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <Features>
        <HtmlFile
          resource={{ _tag: "attachment", attachmentId: "a-1" } as never}
          title="page.html"
          revision={revision()}
          positionKey={positionKey}
        />
      </Features>
    ),
    host,
  );
  const frames = () => [...host.querySelectorAll("iframe")];
  return {
    frames,
    alert: () => host.querySelector('[role="alert"]')?.textContent ?? null,
    change: async (next: string | null) => {
      signed.FileRevision = next;
      setRevision((held) => held + 1);
      await settled();
      flush();
    },
    say: (frame: HTMLIFrameElement, data: unknown) => {
      window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow }));
      flush();
    },
    close: () => {
      dispose();
      host.remove();
    },
  };
}

describe("HtmlFile", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
      run();
      return 0;
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a page out of the app's origin", async () => {
    const page = openPage("sandbox");
    await settled();
    expect(page.frames().map((frame) => frame.getAttribute("sandbox"))).toEqual([
      "allow-scripts allow-forms allow-popups allow-downloads",
    ]);
    page.close();
  });

  it("loads a changed page under the shown one and swaps once its scroll is back", async () => {
    const page = openPage("swap");
    await settled();
    const [shown] = page.frames();
    page.say(shown!, SCROLLED);

    await page.change("r2");
    const [next, held] = page.frames();
    expect(held).toBe(shown);
    expect(next!.hasAttribute("inert")).toBe(true);

    const post = vi.spyOn(next!.contentWindow!, "postMessage");
    next!.dispatchEvent(new Event("load"));
    flush();
    expect(post).toHaveBeenCalledWith(filePreviewRestoreScrollMessage(SCROLLED.params), "*");
    expect(page.frames()).toHaveLength(2);

    page.say(shown!, RESTORED);
    expect(page.frames()).toHaveLength(2);
    page.say(next!, RESTORED);
    expect(page.frames()).toEqual([next]);
    page.close();
  });

  it("replaces a deleted page with the failure, and shows it where it was once it's back", async () => {
    const page = openPage("deleted");
    await settled();
    page.say(page.frames()[0]!, SCROLLED);

    await page.change(null);
    expect(page.frames()).toEqual([]);
    expect(page.alert()).toContain("This file is unavailable.");

    await page.change("r1");
    expect(page.alert()).toBeNull();
    const [frame] = page.frames();
    const post = vi.spyOn(frame!.contentWindow!, "postMessage");
    frame!.dispatchEvent(new Event("load"));
    expect(post).toHaveBeenCalledWith(filePreviewRestoreScrollMessage(SCROLLED.params), "*");
    page.close();
  });

  it("puts the scroll back when the file is shown again", async () => {
    const first = openPage("again");
    await settled();
    first.say(first.frames()[0]!, SCROLLED);
    first.close();

    const again = openPage("again");
    await settled();
    const frame = again.frames()[0]!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    frame.dispatchEvent(new Event("load"));
    expect(post).toHaveBeenCalledWith(filePreviewRestoreScrollMessage(SCROLLED.params), "*");
    again.close();
  });
});

describe("htmlRenewAt", () => {
  const minutes = (count: number) => count * 60_000;
  it("renews shortly before expiry, whatever this computer's clock says", () => {
    expect(htmlRenewAt(minutes(30), 0)).toBe(minutes(28));
    expect(htmlRenewAt(minutes(-500), 0)).toBe(minutes(3));
    expect(htmlRenewAt(minutes(900), 0)).toBe(minutes(60));
  });
});
