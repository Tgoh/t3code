import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { implementation, settled } from "treflex";
import { describe, expect, it, vi } from "vite-plus/test";

import { HtmlRenderFrame } from "./HtmlRender";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { featureTree } from "./testing/featureTree";

const connection = vi.hoisted(() => ({ set: (_detail: string) => {} }));

vi.mock("treflex-solid", async (importOriginal) => {
  const { createSignal: signal } = await import("solid-js");
  return {
    ...(await importOriginal<typeof import("treflex-solid")>()),
    useResource: () => {
      const [detail, setDetail] = signal("connected");
      connection.set = setDetail;
      return { status: () => ({ state: "live", detail: detail() }) };
    },
  };
});

describe("HtmlRenderFrame", () => {
  it("signs an unfinished full-screen page again and reloads it after a reconnect, but not a finished one", async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.show ??= HTMLDialogElement.prototype.showModal;
    Element.prototype.getAnimations ??= () => [];
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
    };
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const signed: string[] = [];
    const { Features } = featureTree(
      {},
      {
        implementations: [
          implementation(assetUrlEffect, () => {
            const Url = `https://host/page-${signed.length + 1}`;
            signed.push(Url);
            return { Url, ExpiresAt: Number.MAX_SAFE_INTEGER };
          }),
        ],
      },
    );
    const host = document.createElement("div");
    document.body.append(host);
    const [shown] = createSignal({ attachmentId: "a-1", title: "Page", width: 600, height: 400 });
    const dispose = render(
      () => (
        <Features>
          <HtmlRenderFrame htmlRender={shown() as never} />
        </Features>
      ),
      host,
    );
    await settled();
    host.querySelector<HTMLButtonElement>('[aria-label="Open full screen"]')!.click();
    await settled();
    const expanded = () =>
      document.querySelector("dialog iframe")?.getAttribute("src")?.split("#", 1)[0];
    expect(expanded()).toBe("https://host/page-1?t3-fullscreen=");

    const reconnect = async () => {
      connection.set("offline");
      flush();
      connection.set("connected");
      await settled();
    };
    await reconnect();
    expect(signed).toHaveLength(2);
    expect(expanded()).toBe("https://host/page-2?t3-fullscreen=");

    const frame = document.querySelector<HTMLIFrameElement>("dialog iframe")!;
    frame.dispatchEvent(new Event("load"));
    await settled();
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 300 } },
        source: frame.contentWindow,
      }),
    );
    await reconnect();
    expect(signed).toHaveLength(2);
    expect(expanded()).toBe("https://host/page-2?t3-fullscreen=");

    frame.focus();
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          jsonrpc: "2.0",
          method: "t3/notifications/keydown",
          params: { key: "Escape", code: "Escape" },
        },
        source: frame.contentWindow,
      }),
    );
    await settled();
    expect(expanded()).toBeUndefined();
    dispose();
    host.remove();
  });
});
