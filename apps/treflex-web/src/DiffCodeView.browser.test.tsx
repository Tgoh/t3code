import type { ReviewCommentContextRecord } from "@t3tools/contracts";
import { render } from "@solidjs/web";
import { createMemo, createSignal, flush, Show } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import DiffCodeView, { type IDiffNotes } from "./DiffCodeView";
import { fileDiffEntries, renderablePatch } from "./diffRendering";
import type { IShownFile } from "./DiffViewer";

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

const LINES = 400;
const added = (path: string, lines: string[]) =>
  [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,1 +1,${lines.length + 1} @@`,
    ...lines.map((line) => `+${line}`),
    " end",
    "",
  ].join("\n");
const lines = Array.from({ length: LINES }, (_, at) => `line ${at + 1}`);
const filesOf = (first: string[]): IShownFile[] => {
  const patch = renderablePatch(added("a.ts", first) + added("b.ts", ["other"]), "test");
  if (patch?.Kind !== "files") throw new Error("no files");
  return fileDiffEntries(patch.Files, "git").map((Entry) => ({
    Entry,
    Collapsed: false,
    Wanted: false,
    Stat: null,
    Problem: null,
    Image: null,
  }));
};
const box = () => page.getByRole("textbox", { name: /Comment on lines/ });

async function mount(split = false) {
  await page.viewport(900, 700);
  const [files, setFiles] = createSignal(filesOf(lines));
  const [comments, setComments] = createSignal<ReviewCommentContextRecord[]>([]);
  const [note, setNote] = createSignal<{
    FileKey: string;
    Record: ReviewCommentContextRecord;
    Text: string;
  } | null>(null);
  const [open, setOpen] = createSignal(true);
  const root = document.body.appendChild(document.createElement("div"));
  root.style.cssText = "height:400px";
  disposers.push(
    render(() => {
      const writing = createMemo(
        () => {
          const held = note();
          return held && { FileKey: held.FileKey, Record: held.Record };
        },
        { equals: (a, b) => a?.Record === b?.Record },
      );
      const notes: IDiffNotes = {
        Section: { Id: "unstaged", Title: "Uncommitted" },
        get Comments() {
          return comments();
        },
        get Writing() {
          return writing();
        },
        get Text() {
          return note()?.Text ?? "";
        },
        Begin: (FileKey, Record) => setNote({ FileKey, Record, Text: "" }),
        Write: (Text) => setNote((held) => held && { ...held, Text }),
        Cancel: () => setNote(null),
        Finish: (record, text) => {
          setNote(null);
          setComments((held) => [...held, { ...record, text }]);
        },
        Delete: (id) => setComments((held) => held.filter((record) => record.contextId !== id)),
      };
      return (
        <Show when={open()}>
          <DiffCodeView
            files={files()}
            split={split}
            wrap={false}
            scheme="light"
            listed={false}
            reveal={null}
            onToggle={() => undefined}
            onOpen={() => undefined}
            onWanted={() => undefined}
            onRetry={() => undefined}
            onMenu={() => undefined}
            copiedPath={(path) => path}
            loadFile={null}
            image={() => null}
            notes={notes}
          />
        </Show>
      );
    }, root),
  );
  flush();
  const scroller = root.querySelector<HTMLElement>(".diff-render-surface")!;
  const shadow = (at = 0) => root.querySelectorAll("diffs-container")[at]?.shadowRoot;
  const row = (line: number, kind = "line", at = 0) =>
    shadow(at)?.querySelector<HTMLElement>(`[data-${kind}="${line}"]`) ?? null;
  await vi.waitFor(() => expect(row(5)?.textContent).toContain("line 5"));
  const plus = () => shadow()?.querySelector<HTMLElement>("[data-utility-button]") ?? null;
  /** Selects lines by their numbers, then presses the + button beside the last. */
  const comment = async (from: number, to: number) => {
    await userEvent.dragAndDrop(row(from, "column-number")!, row(to, "column-number")!, {
      sourcePosition: { x: 4, y: 8 },
      targetPosition: { x: 4, y: 8 },
    });
    await vi.waitFor(() => expect(plus()).toBeTruthy());
    await userEvent.click(plus()!);
  };
  return { comment, row, plus, scroller, files, setFiles, comments, note, setOpen };
}

it("starts a note from the + button and keeps its text off screen and in a new view", async () => {
  const at = await mount();
  await at.comment(3, 5);
  await expect.element(box()).toHaveFocus();
  expect(at.note()?.Record).toMatchObject({ rangeLabel: "+3 to +5", filePath: "a.ts" });
  expect(at.row(4)!.hasAttribute("data-selected-line")).toBe(true);
  await userEvent.keyboard("half a note");
  await expect.element(box()).toHaveValue("half a note");
  await expect.element(box()).toHaveFocus();

  at.scroller.scrollTop = 6_000;
  await expect.element(box()).not.toBeInTheDocument();
  at.scroller.scrollTop = 0;
  await expect.element(box()).toHaveValue("half a note");
  await expect.element(box()).not.toHaveFocus();

  at.setOpen(false);
  await expect.element(box()).not.toBeInTheDocument();
  at.setOpen(true);
  await expect.element(box()).toHaveValue("half a note");
});

it("keeps notes under their lines when the diff changes, and holds several on one line", async () => {
  const at = await mount();
  for (const text of ["First", "Second"]) {
    await at.comment(4, 4);
    await expect.element(box()).toHaveFocus();
    await userEvent.keyboard(`${text}{Control>}{Enter}{/Control}`);
    await expect.element(page.getByText(text)).toBeVisible();
    await expect.element(box()).not.toBeInTheDocument();
  }
  expect(at.row(4)!.hasAttribute("data-selected-line")).toBe(false);
  await at.comment(6, 6);
  await expect.element(box()).toHaveFocus();
  await userEvent.keyboard("draft");

  at.setFiles(filesOf(["new", ...lines]));
  await vi.waitFor(() => {
    const top = (element: Element) => element.getBoundingClientRect().top;
    expect(at.row(5)?.textContent).toContain("line 4");
    expect(top(page.getByText("First").element())).toBeGreaterThan(top(at.row(5)!));
    expect(top(page.getByText("First").element())).toBeLessThan(top(at.row(6)!));
    expect(top(box().element())).toBeGreaterThan(top(at.row(7)!));
    expect(top(box().element())).toBeLessThan(top(at.row(8)!));
  });
  await expect.element(box()).toHaveValue("draft");
  await expect.element(box()).toHaveAccessibleName("Comment on lines +7");
  await expect.element(box()).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(box()).not.toBeInTheDocument();

  await userEvent.hover(page.getByText("First"));
  await page.getByRole("button", { name: "Delete comment" }).first().click();
  await expect.element(page.getByText("First")).not.toBeInTheDocument();
  await expect.element(page.getByText("Second")).toBeVisible();
});

it("offers no + button while a note is being written, and lets another begin once its file goes", async () => {
  const at = await mount();
  await at.comment(2, 2);
  await expect.element(box()).toHaveFocus();
  await userEvent.hover(at.row(8)!);
  expect(at.plus()).toBeNull();
  at.setFiles(filesOf(lines).slice(1));
  await expect.element(box()).not.toBeInTheDocument();
  await userEvent.hover(at.row(1)!);
  await vi.waitFor(() => expect(at.plus()).toBeTruthy());
});
