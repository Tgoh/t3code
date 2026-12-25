import { render } from "@solidjs/web";
import { serializeTableElementToMarkdown } from "@t3tools/shared/markdownClipboard";
import { createSignal, Errored, flush, For } from "solid-js";
import { describe, expect, it, vi } from "vite-plus/test";

import { Markdown, ViewedImage } from "./Markdown";

const mediaDispatch = vi.hoisted(() => vi.fn());
vi.mock("treflex-solid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("treflex-solid")>()),
  useComponentState: () => ({
    state: { Url: null, Failed: false, Size: null },
    dispatch: mediaDispatch,
  }),
}));

vi.mock("./Environment", () => ({
  default: {
    use: () => ({
      colorScheme: () => "dark",
      wordWrap: () => false,
      openMode: () => "remote",
      state: { EnvironmentId: "env", Replica: { Shell: { Threads: {}, Projects: {} } } },
    }),
  },
}));
vi.mock("./OpenThread", () => ({ default: { use: () => ({ state: { Thread: undefined } }) } }));
vi.mock("treflex-solid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("treflex-solid")>()),
  useDispatch: () => () => Promise.resolve(),
}));
vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => undefined }));
vi.mock("./markdownTokens", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./markdownTokens")>();
  return {
    ...actual,
    createMarkdownLexer: (fromUser: boolean) => {
      const lex = actual.createMarkdownLexer(fromUser);
      return (text: string) => {
        if (text.startsWith("bad")) throw new Error(`can't lex ${text}`);
        return lex(text);
      };
    },
  };
});

describe("Markdown", () => {
  it("shows a message that fails to render as its source, leaving the rest up", () => {
    const [texts, setTexts] = createSignal(["**good** one", "bad **two**\nnext"]);
    const onError = vi.fn();
    using logged = vi.spyOn(console, "error");
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Errored fallback="crashed">
          <p>header</p>
          <For each={texts()} keyed={false}>
            {(text) => (
              <section>
                <Markdown text={text()} fromUser={false} />
              </section>
            )}
          </For>
        </Errored>
      ),
      host,
      undefined,
      { onError },
    );
    const rows = () => [...host.querySelectorAll("section")].map((row) => row.innerHTML);
    expect(host.querySelector("p")?.textContent).toBe("header");
    expect(rows()[0]).toContain("<strong>good</strong>");
    expect(rows()[1]).toBe(
      '<div class="chat-markdown whitespace-pre-wrap">bad **two**\nnext</div>',
    );
    expect(onError).toHaveBeenCalledTimes(1);
    expect(logged).not.toHaveBeenCalled();

    setTexts(["**good** one", "fine **two**"]);
    flush();
    expect(rows()[1]).toContain("<strong>two</strong>");
    dispose();
  });

  it("makes a link's descriptive label the file link, with the chip's menu on the keyboard", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => <Markdown text="See [the parser](/repo/src/parse.ts:4)." fromUser={false} />,
      host,
    );
    const link = host.querySelector("a");
    expect(link?.textContent).toBe("the parser");
    expect(link?.getAttribute("href")).toBe("/repo/src/parse.ts:4");
    expect(host.querySelector("button")).toBeNull();

    link!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }),
    );
    flush();
    expect(document.body.textContent).toContain("Copy full path");
    dispose();
    host.remove();
  });

  it("copies a table's file chips as the Markdown they came from", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Markdown
          text={"| File | Note |\n| --- | --- |\n| `/repo/a.ts:3` | a \\| b |"}
          fromUser={false}
        />
      ),
      host,
    );
    expect(serializeTableElementToMarkdown(host.querySelector("table")!)).toBe(
      "| File | Note |\n| --- | --- |\n| `/repo/a.ts:3` | a \\| b |",
    );
    dispose();
    vi.unstubAllGlobals();
  });
});

describe("ViewedImage", () => {
  it("holds a frame sized from the tool's dimensions while it runs, and asks for the file once done", () => {
    const [pending, setPending] = createSignal(true);
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <ViewedImage
          resource={{ _tag: "media-file", threadId: "t", path: "/w/shot.png" } as never}
          fragment=""
          alt="shot.png"
          size="strip"
          pending={pending()}
          knownSize={{ Width: 800, Height: 400 }}
        />
      ),
      host,
    );
    flush();
    const frame = host.querySelector<HTMLElement>('[role="status"]');
    expect(frame?.getAttribute("aria-label")).toBe("Loading image");
    expect(frame?.style.aspectRatio).toBe("800 / 400");
    expect(frame?.style.maxWidth).toBe("min(100%, 30rem, 20rem)");
    expect(mediaDispatch).not.toHaveBeenCalled();

    setPending(false);
    flush();
    expect(mediaDispatch).toHaveBeenCalledTimes(1);
    dispose();
  });
});
