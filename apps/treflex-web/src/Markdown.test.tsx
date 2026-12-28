import { render } from "@solidjs/web";
import { serializeTableElementToMarkdown } from "@t3tools/shared/markdownClipboard";
import { createSignal, Errored, flush, For } from "solid-js";
import { implementation, settled } from "treflex";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { Markdown, ViewedImage } from "./Markdown";
import { readMarkdownFile } from "./markdownFile";
import { withMarkdownTaskChecked } from "./markdownTasks";
import { featureTree } from "./testing/featureTree";

vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => undefined }));
vi.mock("./markdownLexer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./markdownLexer")>();
  return {
    ...actual,
    createMarkdownLexer: (...args: Parameters<typeof actual.createMarkdownLexer>) => {
      const lex = actual.createMarkdownLexer(...args);
      return (...[text, ...more]: Parameters<typeof lex>) => {
        if (text.startsWith("bad")) throw new Error(`can't lex ${text}`);
        return lex(text, ...more);
      };
    },
  };
});

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Markdown", () => {
  it("draws a reply's Markdown block on request, and keeps it drawn when its row mounts again", () => {
    const tree = featureTree({ Session: { CodeWrap: {}, SwitchedBlocks: {} } });
    const text = [
      "````md",
      "---\ntitle: hidden\n---\n# Notes\n",
      "[bad](javascript:alert(1))\n",
      "```md\n# Inner\n```\n",
      "```bash\necho hi\n```",
      "````",
    ].join("\n");
    const mount = (streaming: boolean, reply = true) => {
      const host = document.createElement("div");
      const dispose = render(
        () => (
          <tree.Features>
            <Markdown
              text={text}
              fromUser={false}
              id="item-1"
              reply={reply}
              streaming={streaming}
            />
          </tree.Features>
        ),
        host,
      );
      flush();
      const button = (label: string) =>
        host.querySelectorAll<HTMLElement>(`button[aria-label="${label}"]`);
      return { host, dispose, button };
    };
    for (const other of [mount(true), mount(false, false)]) {
      expect(other.button("Show rendered markdown")).toHaveLength(0);
      other.dispose();
    }

    const first = mount(false);
    expect(first.host.querySelector("h1")).toBeNull();
    first.button("Show rendered markdown")[0]!.click();
    flush();
    expect(first.host.querySelector("h1")?.textContent).toBe("Notes");
    expect(first.host.textContent).not.toContain("title: hidden");
    expect(first.host.querySelector('[href^="javascript"]')).toBeNull();
    // The blocks inside can be copied, but not run or drawn.
    expect(first.button("Copy code")).toHaveLength(3);
    expect(first.button("Run in terminal")).toHaveLength(0);
    expect(first.button("Show rendered markdown")).toHaveLength(0);
    first.dispose();

    const second = mount(false);
    expect(second.host.querySelector("h1")?.textContent).toBe("Notes");
    second.button("Show markdown source")[0]!.click();
    flush();
    expect(second.host.querySelector("h1")).toBeNull();
    expect(second.host.querySelector("pre")?.textContent).toContain("title: hidden");
    second.dispose();
  });

  it("signs a pull request's uploads among raw HTML, at the size their author gave", async () => {
    const upload =
      "https://github.com/user-attachments/assets/11111111-2222-3333-4444-555555555555";
    const signed: unknown[] = [];
    const { Features } = featureTree(
      {},
      {
        implementations: [
          implementation(assetUrlEffect, (({ Resource }: { Resource: unknown }) => {
            signed.push(Resource);
            return { Url: "https://signed.test/a.png", ExpiresAt: Number.MAX_SAFE_INTEGER };
          }) as never),
        ],
      },
    );
    const host = document.createElement("div");
    const page = {
      References: null,
      Emoji: false,
      Breaks: false,
      Cwd: "/app",
      Repository: "acme/app",
    };
    const dispose = render(
      () => (
        <Features>
          <Markdown
            text={`Look: <img width="48" alt="shot" src="${upload}">`}
            fromUser={false}
            host={page}
            threadless
          />
        </Features>
      ),
      host,
    );
    flush();
    await settled();
    flush();
    expect(signed).toEqual([
      { _tag: "github-media", cwd: "/app", url: upload, repository: "acme/app" },
    ]);
    const image = host.querySelector<HTMLImageElement>('img[aria-label="Preview shot"]');
    expect(image?.src).toBe("https://signed.test/a.png");
    expect(image?.style.maxWidth).toBe("min(100%, 30rem, 48px)");
    dispose();
  });

  it("shows a message that fails to render as its source, leaving the rest up", () => {
    const [texts, setTexts] = createSignal(["**good** one", "bad **two**\nnext"]);
    const onError = vi.fn();
    using logged = vi.spyOn(console, "error");
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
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
        </Features>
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
    const { Features } = featureTree();
    const dispose = render(
      () => (
        <Features>
          <Markdown text="See [the parser](/repo/src/parse.ts:4)." fromUser={false} />
        </Features>
      ),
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

  it("keeps drawing text that streams in after a file path", () => {
    const [text, setText] = createSignal("See /home/me/a.ts and");
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={text()} fromUser={false} />
        </Features>
      ),
      host,
    );
    setText("See /home/me/a.ts and the rest");
    flush();
    expect(host.textContent).toBe("See a.ts and the rest");
    dispose();
  });

  it("draws a task list in a message, tight or loose, with checkboxes that can't be ticked", () => {
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={"- [ ] open\n- [x] done\n\n1. [ ] loose\n\n2. plain"} fromUser={false} />
        </Features>
      ),
      host,
    );
    const items = [...host.querySelectorAll("li")];
    expect(items.map((item) => item.className)).toEqual([
      "task-list-item",
      "task-list-item",
      "task-list-item",
      "",
    ]);
    const boxes = [...host.querySelectorAll("input")];
    expect(boxes.map((box) => [box.checked, box.disabled, box.parentElement?.tagName])).toEqual([
      [false, true, "LI"],
      [true, true, "LI"],
      [false, true, "P"],
    ]);
    dispose();
  });

  it("draws each task once in a reply with raw HTML, however often its text grows", () => {
    const reply = "<details>\n\n- [ ] open\n- [x] done\n\n1. [ ] loose\n\n2. plain\n\n</details>";
    const [text, setText] = createSignal(reply);
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={text()} fromUser={false} streaming />
        </Features>
      ),
      host,
    );
    for (const more of ["\n\nMore", "\n\nMore <input value='x'> text"]) {
      setText(reply + more);
      flush();
    }
    const boxes = [...host.querySelectorAll("input")];
    expect(
      boxes.map((box) => [box.type, box.checked, box.disabled, box.parentElement?.tagName]),
    ).toEqual([
      ["checkbox", false, true, "LI"],
      ["checkbox", true, true, "LI"],
      ["checkbox", false, true, "P"],
      ["checkbox", false, true, "P"],
    ]);
    expect(host.querySelectorAll("li.task-list-item")).toHaveLength(3);
    dispose();
  });

  it("highlights code as it streams, keeping its finished lines, and once an unclosed fence ends", async () => {
    const [text, setText] = createSignal("```ts\nconst a = 1;\nlet");
    const [streaming, setStreaming] = createSignal(true);
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={text()} fromUser={false} streaming={streaming()} />
        </Features>
      ),
      host,
    );
    flush();
    const code = () => host.querySelector("code")!;
    const line = () => code().querySelector("span span")?.closest("code > *");
    await vi.waitFor(() => {
      flush();
      expect(line()).toBeTruthy();
    }, 10_000);
    const first = line();
    setText("```ts\nconst a = 1;\nlet b = 2;\nb");
    flush();
    expect(host.querySelectorAll("pre")).toHaveLength(1);
    expect(code().textContent).toBe("const a = 1;\nlet b = 2;\nb");
    expect(line()).toBe(first);
    setStreaming(false);
    flush();
    expect(line()).toBe(first);
    dispose();
  });

  it("links files among raw HTML as it does elsewhere", () => {
    const written = [
      "[C:/r/a.ts](C:/r/a.ts) [`b.ts:4`](/r/b.ts:4) [the notes](/r/my%20notes.md)",
      "[x](/r/a\\(1\\).ts) [win](C:\\r\\w.ts) [url](file:///r/u.ts)",
      "`/r/c.ts:3` `plain` /home/me/d.ts and /home/me/x&amp;y.ts",
      "[`/r/in.ts`](https://x.dev) [/home/me/in.ts](nowhere)",
    ].join(" and ");
    const { Features } = featureTree();
    const chips = (text: string) => {
      const host = document.createElement("div");
      const dispose = render(
        () => (
          <Features>
            <Markdown text={text} fromUser={false} />
          </Features>
        ),
        host,
      );
      flush();
      const found = [...host.querySelectorAll("a, button")].map((link) => [
        link.nodeName,
        link.textContent,
        link.getAttribute("href"),
        link.getAttribute("data-tip"),
      ]);
      const shown = host.textContent?.trim();
      dispose();
      return { found, shown };
    };
    const plain = chips(written);
    expect(plain.found.map(([, label]) => label)).toEqual([
      "a.ts",
      "b.ts · L4",
      "the notes",
      "x",
      "win",
      "url",
      "c.ts · L3",
      "d.ts",
      "x&y.ts",
      "/r/in.ts",
      "/home/me/in.ts",
    ]);
    expect(chips(`<b></b>${written}`)).toEqual(plain);
    expect(chips(`<details open>\n\n${written}\n\n</details>`).found).toEqual(plain.found);
  });

  it("gives raw HTML's own file links the menu and copy text of others, and nothing more", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const { Features } = featureTree();
    const text = [
      '<details open><summary>Files</summary><a id="spot" href="/r/a.ts:4">the <b>parser</b></a>',
      '<table><tr><td><a href="C:\\r\\t.ts">t.ts</a></td></tr></table>',
      '<a class="no" href="javascript:alert(1)//x.ts">run</a>',
      '<a class="no" href="java&#10;script:alert(1)">run</a>',
      '<a class="no" href="//host/share/a.ts">share</a>',
      '<span data-thread-href="https://app.t3.codes/x">thread</span>',
      '<b data-file-href="/r/hidden.ts">hidden</b>',
      '<a href="https://x.dev" data-file-href="/r/hidden.ts">web</a></details>',
    ].join("\n");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={text} fromUser={false} />
        </Features>
      ),
      host,
    );
    flush();
    const hrefs = [...host.querySelectorAll("a[href]")].map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual(["/r/a.ts:4", "https://x.dev"]);
    expect(host.querySelector("[data-thread-href], [data-file-href]")).toBeNull();
    expect(host.querySelector("[data-fragment]")?.textContent).toBe("the parser");
    expect(host.querySelectorAll("b")).toHaveLength(2);
    expect(serializeTableElementToMarkdown(host.querySelector("table")!)).toContain(
      "[t.ts](C:\\r\\t.ts)",
    );
    host
      .querySelector("a[href] b")!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 5, clientY: 5 }));
    flush();
    const items = [...document.querySelectorAll('[role="menuitem"]')].map(
      (item) => item.textContent,
    );
    expect(items).toEqual(["Copy full path"]);
    dispose();
    host.remove();
  });

  it("gives web links their menu, from Markdown and from raw HTML, and leaves other links alone", () => {
    const { Features } = featureTree();
    const host = document.createElement("div");
    document.body.append(host);
    const [text, setText] = createSignal("[site](https://x.dev) [mail](mailto:a@x.dev)");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={text()} fromUser={false} />
        </Features>
      ),
      host,
    );
    const items = () =>
      [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
    const rightClick = (href: string) => {
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 5,
        clientY: 5,
      });
      host.querySelector(`a[href="${href}"]`)!.dispatchEvent(event);
      flush();
      return event.defaultPrevented;
    };
    expect(rightClick("mailto:a@x.dev")).toBe(false);
    expect(items()).toEqual([]);
    expect(rightClick("https://x.dev")).toBe(true);
    expect(items()).toEqual(["Open in system browser", "Copy Link"]);

    setText('<p><a href="https://y.dev">other</a></p>');
    flush();
    host
      .querySelector('a[href="https://y.dev"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }));
    flush();
    expect(items()).toEqual(["Open in system browser", "Copy Link"]);
    dispose();
    host.remove();
  });

  it.each([
    ["an image", "Look ![shot](https://i.dev/a.png)", "img", "Copy URL"],
    [
      "raw HTML's image",
      '<p>Look <img alt="shot" src="https://i.dev/a.png"></p>',
      "img",
      "Copy URL",
    ],
    [
      "a link in raw HTML's table",
      '<table><tr><td><a href="https://x.dev">site</a></td></tr></table>',
      "td a",
      "Open in system browser",
    ],
    ["a file", "See [a.ts](/r/a.ts)", "button", "Copy full path"],
    ["a video in a link", "Look [![v](https://i.dev/a.mp4)](https://x.dev)", "video", "Copy URL"],
    [
      "an image in a link",
      "Look [![shot](https://i.dev/a.png)](https://x.dev)",
      "img",
      "Open in system browser",
    ],
    [
      "raw HTML's image in a link",
      '<p>Look <a href="https://x.dev"><img alt="shot" src="https://i.dev/a.png"></a></p>',
      "img",
      "Open in system browser",
    ],
  ])("opens one menu for %s, in the dialog it's in", (_name, text, target, first) => {
    const { Features } = featureTree();
    const host = document.createElement("dialog");
    document.body.append(host);
    const dispose = render(
      () => (
        <Features>
          <Markdown text={text} fromUser={false} />
        </Features>
      ),
      host,
    );
    flush();
    host
      .querySelector(`.chat-markdown ${target}`)!
      .dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
      );
    flush();
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
    expect(host.querySelector('[role="menuitem"]')?.textContent).toBe(first);
    dispose();
    host.remove();
  });

  it("links a workflow run to its page here, from Markdown and from raw HTML", () => {
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Markdown
            text={
              "[run](/workflows?env=env-1&run=r1)\n\n" +
              '<p><a href="/workflows?env=env-1&amp;run=r2">raw</a></p>\n\n' +
              '<p><a href="https://x.dev" data-workflow-href="/workflows?env=e&amp;run=r3">web</a></p>'
            }
            fromUser={false}
          />
        </Features>
      ),
      host,
    );
    flush();
    const links = [...host.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/?workflows=&run=r1&env=env-1",
      "/?workflows=&run=r2&env=env-1",
      "https://x.dev",
    ]);
    expect(links[2]!.hasAttribute("data-workflow-href")).toBe(false);
    dispose();
  });

  it("ticks a previewed file's tasks among raw HTML, keeping what's on the page", () => {
    const spanning =
      "<details>\n\n- [ ] a\n  - [x] b\n\n</details>\n\n<input type=checkbox>\n\n- [ ] c\n";
    const inline = "plain\n\n- [ ] <b>a</b>\n- [x] b\n";
    const { Features } = featureTree();
    for (const [source, task, expected] of [
      [spanning, 1, spanning.replace("[x] b", "[ ] b")],
      [spanning, 2, spanning.replace("[ ] c", "[x] c")],
      [inline, 0, inline.replace("[ ]", "[x]")],
    ] as const) {
      const [text, setText] = createSignal<string>(source);
      const [refuses, setRefuses] = createSignal(true);
      const host = document.createElement("div");
      const dispose = render(
        () => (
          <Features>
            <Markdown
              text={text()}
              fromUser={false}
              files={{
                Cwd: undefined,
                BaseDir: undefined,
                Read: () => readMarkdownFile(text()),
                OpenFragment: () => {},
              }}
              onTask={(ref, checked) => {
                const next = withMarkdownTaskChecked(text(), ref, checked, (held) => held);
                if (refuses() || next === null) return false;
                setText(next);
                return true;
              }}
            />
          </Features>
        ),
        host,
      );
      flush();
      document.body.append(host);
      const states = () => [...host.querySelectorAll("input")].map((box) => box.checked);
      const box = host.querySelector<HTMLInputElement>(`[data-task="${task}"]`)!;
      const before = states();
      box.click();
      expect(states()).toEqual(before);
      setRefuses(false);
      flush();
      box.click();
      flush();
      expect(text()).toBe(expected);
      expect(box.isConnected).toBe(true);
      const changed = states().filter((state, index) => state !== before[index]);
      expect(changed).toEqual([box.checked]);
      dispose();
      host.remove();
    }
  });

  it("keeps a message's links to headings and notes within it, with no ids for messages to share", () => {
    const { Features } = featureTree();
    const host = document.createElement("div");
    const text = [
      "[second](#setup-1) [path](#srcindexts) [gone](#only-below) Claim[^1].",
      "",
      "## Setup",
      "",
      "## Setup",
      "",
      "## `src/index.ts`",
      "",
      "[^1]: Note",
    ].join("\n");
    const html = "<details>\n\n[named](#spot) [again](#title)\n\n</details>\n\n<b id='spot'>x</b>";
    const texts = [text, text, `${html}\n\n# Title\n\n# Only below`];
    const dispose = render(
      () => (
        <Features>
          <For each={texts}>
            {(held) => (
              <section>
                <Markdown text={held} fromUser={false} />
              </section>
            )}
          </For>
        </Features>
      ),
      host,
    );
    flush();
    expect(host.querySelectorAll("[id]")).toHaveLength(0);
    const shown: Element[] = [];
    const scroll = vi.fn(function (this: Element) {
      shown.push(this);
    });
    Element.prototype.scrollIntoView = scroll;
    const [, second, last] = host.querySelectorAll("section:not([data-footnotes])");
    const follow = (message: Element, selector: string) => {
      shown.length = 0;
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      message.querySelector(selector)!.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      return shown[0];
    };
    document.body.append(host);
    expect(follow(second!, '[href="#setup-1"]')).toBe(second!.querySelectorAll("h2")[1]);
    expect(follow(second!, '[href="#srcindexts"]')).toBe(second!.querySelectorAll("h2")[2]);
    expect(follow(second!, "[data-footnote-ref]")).toBe(second!.querySelector("li"));
    expect(follow(second!, "[data-footnote-backref]")).toBe(
      second!.querySelector("[data-footnote-ref]"),
    );
    expect(follow(second!, '[href="#only-below"]')).toBeUndefined();
    expect(follow(last!, '[href="#spot"]')).toBe(last!.querySelector("b"));
    expect(follow(last!, '[href="#title"]')).toBe(last!.querySelector("h1"));
    dispose();
    host.remove();
  });

  it.each([
    ["raw HTML's table", (links: string) => `<table><tr><td>${links}</td></tr></table>`],
    ["raw HTML's text", (links: string) => `<p>${links}</p>`],
  ])("follows heading, workflow and thread links once in %s", (_name, inside) => {
    const { Features, runtime } = featureTree();
    const dispatched = vi.spyOn(runtime, "dispatch").mockResolvedValue(undefined as never);
    const host = document.createElement("div");
    document.body.append(host);
    const image = '<img alt="shot" src="https://i.dev/a.png">';
    const links = [
      '<a href="#title">title</a>',
      `<a href="#title">${image}</a>`,
      '<a href="/workflows?env=env-1&amp;run=r1">run</a>',
      '<a href="t3-thread://v2/env-1/thread-2">thread</a>',
      `<a href="https://x.dev">${image}</a>`,
    ].join(" ");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={`${inside(links)}\n\n<h2>Title</h2>`} fromUser={false} />
        </Features>
      ),
      host,
    );
    flush();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const text = (name: string) =>
      [...host.querySelectorAll("a")].find((link) => link.textContent === name)!;
    const [pictured, web] = host.querySelectorAll("a img");
    const follow = (target: Element) => {
      scroll.mockClear();
      dispatched.mockClear();
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      target.dispatchEvent(click);
      return [click.defaultPrevented, scroll.mock.calls.length, dispatched.mock.calls.length];
    };
    expect({
      Heading: follow(text("title")),
      Pictured: follow(pictured!),
      Run: follow(text("run")),
      Thread: follow(text("thread")),
      Web: follow(web!),
    }).toEqual({
      Heading: [true, 1, 0],
      Pictured: [true, 1, 0],
      Run: [true, 0, 1],
      Thread: [false, 0, 1],
      Web: [false, 0, 0],
    });
    expect(document.querySelector("dialog")).toBeNull();
    dispose();
    host.remove();
  });

  it("shows untrusted Markdown as text and layout, with nothing that loads or acts", () => {
    const every = [
      "[a](https://x.dev) ![b](https://x.dev/i.png) `/repo/c.ts` <img src=y> [**d** e](f)",
      "https://x.dev/auto and /repo/src/parse.ts:4 and `&lt;`",
      "![alone](https://x.dev/j.png)",
      "<details><img src=z onerror=alert(1)></details>",
      "> - [nested](https://x.dev) <b>bold</b>\n> - [ ] ![task](k.png)",
      "| [h](https://x.dev) |\n| --- |\n| ![cell](l.png) `/repo/m.ts` |",
      "# [heading](/repo/n.ts)",
      "[ref][r] t3://thread/1\n\n[r]: https://x.dev",
      "```mermaid\nflowchart LR\nA --> B\n```",
    ].join("\n\n");
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Markdown text={every} fromUser={false} inert />
        </Features>
      ),
      host,
    );
    expect(host.querySelectorAll("a, img, video, audio, details, iframe, svg.pele")).toHaveLength(
      0,
    );
    const buttons = [...host.querySelectorAll("button")];
    expect([...new Set(buttons.map((button) => button.getAttribute("aria-label")))]).toEqual([
      "Copy table",
      "Wrap lines",
      "Copy code",
    ]);
    const paragraphs = [...host.querySelectorAll(".chat-markdown > p")];
    expect(paragraphs.map((p) => p.textContent)).toEqual([
      "a b /repo/c.ts  d e",
      "https://x.dev/auto and /repo/src/parse.ts:4 and &lt;",
      "alone",
      "ref t3://thread/1",
    ]);
    expect(host.querySelector("p strong")?.textContent).toBe("d");
    expect(host.querySelector("blockquote")?.textContent).toContain("nested bold");
    expect(host.querySelector("pre")?.textContent).toContain("A --> B");
    dispose();
  });

  it("copies a table's file chips as the Markdown they came from", () => {
    const host = document.createElement("div");
    const { Features } = featureTree();
    const dispose = render(
      () => (
        <Features>
          <Markdown
            text={"| File | Note |\n| --- | --- |\n| `/repo/a.ts:3` | a \\| b |"}
            fromUser={false}
          />
        </Features>
      ),
      host,
    );
    expect(serializeTableElementToMarkdown(host.querySelector("table")!)).toBe(
      "| File | Note |\n| --- | --- |\n| `/repo/a.ts:3` | a \\| b |",
    );
    dispose();
  });
});

describe("ViewedImage", () => {
  it("holds a frame sized from the tool's dimensions while it runs, and asks for the file once done", async () => {
    const [pending, setPending] = createSignal(true);
    const sign = vi.fn(() => ({ Url: "https://host/shot.png", ExpiresAt: 1 }));
    const { Features } = featureTree(
      {},
      { implementations: [implementation(assetUrlEffect, sign)] },
    );
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <ViewedImage
            resource={{ _tag: "media-file", threadId: "t", path: "/w/shot.png" } as never}
            fragment=""
            alt="shot.png"
            size="strip"
            pending={pending()}
            knownSize={{ Width: 800, Height: 400 }}
          />
        </Features>
      ),
      host,
    );
    flush();
    const frame = host.querySelector<HTMLElement>('[role="status"]');
    expect(frame?.getAttribute("aria-label")).toBe("Loading image");
    expect(frame?.style.aspectRatio).toBe("800 / 400");
    expect(frame?.style.maxWidth).toBe("min(100%, 30rem, 20rem)");
    await settled();
    expect(sign).not.toHaveBeenCalled();

    setPending(false);
    flush();
    await settled();
    expect(sign).toHaveBeenCalledTimes(1);
    dispose();
  });
});
