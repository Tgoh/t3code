import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { describe, expect, it, vi } from "vite-plus/test";

import { HtmlRenderFrame } from "./HtmlRender";

const media = vi.hoisted(() => ({ signed: [] as string[] }));
const connection = vi.hoisted(() => ({ set: (_detail: string) => {} }));

vi.mock("treflex-solid", async (importOriginal) => {
  const { createSignal: signal } = await import("solid-js");
  return {
    ...(await importOriginal<typeof import("treflex-solid")>()),
    useComponentState: () => {
      const [url, setUrl] = signal<string | null>(null);
      return {
        state: {
          get Url() {
            return url();
          },
          Failed: false,
          ExpiresAt: Number.MAX_SAFE_INTEGER,
        },
        dispatch: async () => {
          const next = `https://host/page-${media.signed.length + 1}`;
          media.signed.push(next);
          setUrl(next);
        },
      };
    },
    useResource: () => {
      const [detail, setDetail] = signal("connected");
      connection.set = setDetail;
      return { status: () => ({ State: "live", Detail: detail() }) };
    },
  };
});

vi.mock("./Environment", () => ({
  default: {
    use: () => ({
      colorScheme: () => "dark",
      keybindings: () => [],
      state: { EnvironmentId: "env", Replica: { Shell: {} } },
    }),
  },
}));

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
    flush();
  }
};

describe("HtmlRenderFrame", () => {
  it("signs an unfinished full-screen page again and reloads it after a reconnect, but not a finished one", async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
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
    media.signed.length = 0;
    const host = document.createElement("div");
    document.body.append(host);
    const [shown] = createSignal({ attachmentId: "a-1", title: "Page", width: 600, height: 400 });
    const dispose = render(() => <HtmlRenderFrame htmlRender={shown() as never} />, host);
    await settle();
    host.querySelector<HTMLButtonElement>('[aria-label="Open full screen"]')!.click();
    await settle();
    const expanded = () =>
      document.querySelector("dialog iframe")?.getAttribute("src")?.split("#", 1)[0];
    expect(expanded()).toBe("https://host/page-1");

    const reconnect = async () => {
      connection.set("offline");
      flush();
      connection.set("connected");
      await settle();
    };
    await reconnect();
    expect(media.signed).toHaveLength(2);
    expect(expanded()).toBe("https://host/page-2");

    const frame = document.querySelector<HTMLIFrameElement>("dialog iframe")!;
    frame.dispatchEvent(new Event("load"));
    await settle();
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 300 } },
        source: frame.contentWindow,
      }),
    );
    await reconnect();
    expect(media.signed).toHaveLength(2);
    expect(expanded()).toBe("https://host/page-2");
    dispose();
    host.remove();
  });
});
