import { render } from "@solidjs/web";
import { createSignal, Errored, flush, For } from "solid-js";
import { describe, expect, it, vi } from "vite-plus/test";

import type { IWireTurnItem } from "./Infrastructure/wire";
import { featureTree } from "./testing/featureTree";
import { ToolInspector } from "./ToolInspector";

vi.mock("./Markdown", () => ({
  ViewedImage: () => null,
  useMediaUrl: (resource: { attachmentId: string }) => ({
    state: { Url: `/signed/${resource.attachmentId}`, Failed: false },
    failed: () => {},
  }),
}));
vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => undefined }));
vi.mock("./codeHighlight", () => ({
  cachedHighlight: (code: string) => {
    if (code.includes("bad")) throw new Error(`can't highlight ${code}`);
    return `<b>${code}</b>`;
  },
  highlight: async () => "",
  fileTokenizer: async () => null,
}));

vi.stubGlobal(
  "IntersectionObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(private readonly callback: () => void) {}
    observe() {
      this.callback();
    }
    disconnect() {}
  },
);

const command = (input: string, output: string) =>
  ({ type: "command_execution", input, output }) as unknown as IWireTurnItem;

describe("ToolInspector", () => {
  it("shows a command and output that fail to highlight as plain text, leaving the rest up", () => {
    const [items, setItems] = createSignal([
      command("echo ok", '{"ok":1}'),
      command("echo bad", '{"bad":1}'),
    ]);
    const onError = vi.fn();
    using logged = vi.spyOn(console, "error");
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Errored fallback="crashed">
            <p>header</p>
            <For each={items()} keyed={false}>
              {(item) => (
                <section>
                  <ToolInspector
                    id="row"
                    item={item()}
                    detail={undefined}
                    liveOutput={false}
                    label=""
                    onOpenDiff={() => {}}
                  />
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
    const rows = () =>
      [...host.querySelectorAll("section")].map((row) => [
        row.querySelector(".text-foreground\\/85")?.innerHTML,
        row.querySelector("pre")?.innerHTML,
      ]);
    expect(host.querySelector("p")?.textContent).toBe("header");
    expect(rows()[1]).toEqual(["echo bad", '{"bad":<wbr>1}']);
    expect(rows()[0]?.join("")).toContain("<b>echo ok</b>");
    expect(rows()[0]?.join("")).toContain('<b>{"ok":<wbr>1}</b>');
    expect(onError).toHaveBeenCalledTimes(2);
    expect(logged).not.toHaveBeenCalled();

    const row = host.querySelectorAll("section")[1];
    setItems([command("echo ok", '{"ok":1}'), command("echo fine", '{"fine":1}')]);
    flush();
    expect(host.querySelectorAll("section")[1]).toBe(row);
    expect(rows()[1]?.join("")).toContain("<b>echo fine</b>");
    expect(rows()[1]?.join("")).toContain('<b>{"fine":<wbr>1}</b>');
    dispose();
  });

  const inspect = (item: Record<string, unknown>, label = "", onOpenDiff = () => {}) => {
    const { Features } = featureTree();
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <ToolInspector
            id="row"
            item={item as unknown as IWireTurnItem}
            detail={undefined}
            liveOutput={false}
            label={label}
            onOpenDiff={onOpenDiff}
          />
        </Features>
      ),
      host,
    );
    flush();
    return { host, dispose };
  };

  it("links each file attached to an answer, an image by its thumbnail", () => {
    const { host, dispose } = inspect({
      type: "user_input_request",
      status: "completed",
      questions: [{ id: "why", header: "Why", question: "Why?", options: [] }],
      questionAnswer: {
        requestId: "req-1",
        questionTextById: { why: "Why?" },
        answers: { why: "Because" },
        attachmentsByQuestionId: {
          why: [
            { type: "file", id: "att-1", name: "notes.md" },
            { type: "image", id: "att-2", name: "shot.png" },
          ],
        },
      },
    });
    expect(
      [...host.querySelectorAll("a")].map((link) => [
        link.getAttribute("href"),
        link.textContent,
        link.querySelector("img")?.alt,
      ]),
    ).toEqual([
      ["/signed/att-1", "notes.md", undefined],
      ["/signed/att-2", "", "shot.png"],
    ]);
    dispose();
  });

  it("clamps a long command until Show more", () => {
    using _height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(200);
    using _client = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(64);
    const { host, dispose } = inspect({ type: "command_execution", input: "echo 1\necho 2" });
    const command = host.querySelector<HTMLElement>("[id]");
    expect(command?.classList.contains("line-clamp-4")).toBe(true);
    const button = host.querySelector("button");
    expect(button?.textContent).toBe("Show more");
    button?.click();
    flush();
    expect(command?.classList.contains("line-clamp-4")).toBe(false);
    expect(button?.textContent).toBe("Show less");
    dispose();
  });

  it("shows matched lines per file, and the pattern only when the label lacks it", () => {
    const search = (title: string) => ({
      type: "file_search",
      status: "completed",
      title,
      pattern: "foo",
      results: [
        { fileName: "src/a.ts", line: 3, preview: "  const foo = 1" },
        { fileName: "src/a.ts", line: 9, preview: "foo()" },
      ],
    });
    const named = inspect(search("Searched foo"));
    expect(named.host.textContent).toContain("2 matches");
    expect([...named.host.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual([
      "foo",
      "foo",
    ]);
    expect(named.host.textContent).not.toMatch(/^foo/);
    named.dispose();
    const titled = inspect(search("Searched code"));
    expect(titled.host.firstElementChild?.firstElementChild?.textContent).toBe("foo");
    titled.dispose();
  });

  it("lists a rename with both paths, and leaves an edit's path to a row that names it", () => {
    const rename = inspect({
      type: "file_change",
      status: "completed",
      fileName: "src/new.ts",
      changes: [{ operation: "rename", oldPath: "src/old.ts", path: "src/new.ts" }],
    });
    expect(rename.host.querySelector("li")?.textContent).toBe("rename src/old.ts → src/new.ts");
    rename.dispose();
    const edit = {
      type: "file_change",
      status: "completed",
      fileName: "src/a.ts",
      additions: 1,
      deletions: 2,
      changes: [{ operation: "modify", path: "src/a.ts" }],
    };
    const onOpenDiff = vi.fn();
    const named = inspect(edit, "Edited src/a.ts", onOpenDiff);
    expect(named.host.textContent).toBe("+1 -2Open diff");
    named.host.querySelector("button")?.click();
    expect(onOpenDiff).toHaveBeenCalledOnce();
    named.dispose();
    const unnamed = inspect(edit, "Edited a file");
    expect(unnamed.host.textContent).toBe("src/a.ts+1 -2Open diff");
    unnamed.dispose();
  });

  it("shows a file read as an excerpt, and a missing file as its error", () => {
    const read = inspect({
      type: "dynamic_tool",
      status: "completed",
      toolName: "Read",
      input: { file_path: "/w/a.ts" },
      output: {
        type: "text",
        file: {
          filePath: "/w/a.ts",
          content: "one\ntwo",
          startLine: 4,
          numLines: 2,
          totalLines: 9,
        },
      },
    });
    expect(read.host.textContent).toContain("L4-5");
    expect([...read.host.querySelectorAll("code")].map((line) => line.textContent)).toEqual([
      "one",
      "two",
    ]);
    read.dispose();
    const missing = inspect({
      type: "dynamic_tool",
      status: "failed",
      toolName: "Read",
      input: { file_path: "src/gone.ts" },
      output: "File not found: src/gone.ts",
    });
    expect(missing.host.textContent).toBe("File not found: src/gone.ts");
    missing.dispose();
  });
});
