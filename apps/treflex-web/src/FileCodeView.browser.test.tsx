import { render } from "@solidjs/web";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import FileCodeView, { type IFileNotes } from "./FileCodeView";
import type { INoteMove, IShownNote } from "./FileNotes";
import type { ILineRange } from "./fileSelection";
import { startDiffWorkers } from "./testing/diffWorkers";

startDiffWorkers("light");

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

const LINES = 400;
const TEXT = Array.from({ length: LINES }, (_, at) => `line ${at + 1}`).join("\n");
const box = () => page.getByRole("textbox", { name: /Comment on lines/ });
const toolbar = () => page.getByRole("toolbar", { name: "Selection actions" });

async function mount(editable: boolean) {
  await page.viewport(900, 700);
  const [notes, setNotes] = createSignal<readonly IShownNote[]>([]);
  const [text, setText] = createSignal(TEXT);
  const [open, setOpen] = createSignal(true);
  const onQuote = vi.fn<(lines: ILineRange, contents: string) => void>();
  const onFinish = vi.fn<(text: string, contents: string) => void>();
  const moves: INoteMove[][] = [];
  const draft = () => notes().find((note) => note.Draft);
  const change = (id: string, next: Partial<IShownNote>) =>
    setNotes((held) => held.map((note) => (note.Id === id ? { ...note, ...next } : note)));
  const handlers = (): IFileNotes => ({
    Shown: notes(),
    Begin: (note) => setNotes((held) => [...held, { ...note, Text: "", Draft: true }]),
    Write: (written) => change(draft()!.Id, { Text: written }),
    Cancel: () => setNotes((held) => held.filter((note) => !note.Draft)),
    Finish: (written, contents) => {
      onFinish(written, contents);
      change(draft()!.Id, { Text: written, Draft: false });
    },
    Delete: (id) => setNotes((held) => held.filter((note) => note.Id !== id)),
    Move: async (moved) => {
      moves.push(moved);
      for (const { Id, End } of moved) if (End !== null) change(Id, { Start: End, End });
    },
  });
  const root = document.body.appendChild(document.createElement("div"));
  root.style.cssText = "display:flex;height:400px";
  disposers.push(
    render(
      () => (
        <Show when={open()}>
          <FileCodeView
            name="notes.txt"
            text={text()}
            wrap={false}
            scheme="light"
            positionKey={null}
            revealLine={null}
            revealId={0}
            revealedId={0}
            onRevealed={() => undefined}
            onEdit={
              editable
                ? async (next) => {
                    setText(next);
                  }
                : undefined
            }
            notes={editable ? handlers() : undefined}
            onQuote={onQuote}
          />
        </Show>
      ),
      root,
    ),
  );
  flush();
  const scroller = root.querySelector<HTMLElement>(".file-preview-virtualizer")!;
  const shadow = () => root.querySelector("diffs-container")?.shadowRoot;
  const row = (line: number, kind = "line") =>
    shadow()?.querySelector<HTMLElement>(`[data-${kind}="${line}"]`) ?? null;
  await vi.waitFor(() => expect(row(5)?.textContent).toContain("line 5"));
  if (editable)
    await vi.waitFor(() => expect(shadow()?.querySelector("[contenteditable]")).toBeTruthy());
  /** Drags between two rows, as a reader selects lines or text. */
  const drag = async (from: number, to: number, kind = "line") => {
    await userEvent.dragAndDrop(row(from, kind)!, row(to, kind)!, {
      // Clear of the + button, which covers the start of the line under the pointer.
      sourcePosition: { x: kind === "line" ? 30 : 4, y: 8 },
      targetPosition: { x: kind === "line" ? 50 : 6, y: 8 },
    });
  };
  return { drag, row, scroller, notes, moves, onQuote, onFinish, setOpen };
}

const selectedRows = (at: Awaited<ReturnType<typeof mount>>) =>
  Array.from({ length: 10 }, (_, line) => line + 1).filter((line) =>
    at.row(line)?.hasAttribute("data-selected-line"),
  );

it("starts a note from the line numbers, and keeps its text off screen and in a new view", async () => {
  const at = await mount(true);
  await at.drag(3, 5, "column-number");
  await expect.element(box()).toHaveFocus();
  expect(at.notes()).toMatchObject([{ Start: 3, End: 5, Draft: true }]);
  expect(selectedRows(at)).toEqual([3, 4, 5]);
  await userEvent.keyboard("half a note");

  at.scroller.scrollTop = 6_000;
  await expect.element(box()).not.toBeInTheDocument();
  at.scroller.scrollTop = 0;
  await expect.element(box()).toHaveValue("half a note");
  await expect.element(box()).not.toHaveFocus();

  at.setOpen(false);
  await expect.element(box()).not.toBeInTheDocument();
  at.setOpen(true);
  await expect.element(box()).toHaveValue("half a note");
  await expect.element(box()).not.toHaveFocus();
});

it("comments on selected text, and moves the note as lines are added above it", async () => {
  const at = await mount(true);
  await at.drag(6, 7);
  await page.getByRole("button", { name: "Comment on selection" }).click();
  await expect.element(box()).toHaveFocus();
  expect(at.notes()).toMatchObject([{ Start: 6, End: 7 }]);
  await userEvent.keyboard("Rename{Control>}{Enter}{/Control}");
  expect(at.onFinish).toHaveBeenCalledExactlyOnceWith("Rename", TEXT);
  await expect.element(page.getByText("Rename")).toBeVisible();

  await userEvent.click(at.row(2)!, { position: { x: 60, y: 8 } });
  await userEvent.keyboard("{Home}{Enter}");
  await vi.waitFor(() => expect(at.notes()[0]?.End).toBe(8));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(at.notes()[0]?.End).toBe(9));
  await expect.element(page.getByText("Rename")).toBeVisible();
  const note = page.getByText("Rename").element().getBoundingClientRect();
  expect(note.top).toBeGreaterThanOrEqual(at.row(9)!.getBoundingClientRect().bottom - 1);
  expect(note.bottom).toBeLessThanOrEqual(at.row(10)!.getBoundingClientRect().top + 1);

  await at.drag(8, 10);
  await userEvent.keyboard("{Backspace}");
  await vi.waitFor(() => expect(at.moves.at(-1)).toMatchObject([{ End: null }]));
  await userEvent.keyboard("{Control>}z{/Control}");
  await vi.waitFor(() => expect(at.moves.at(-1)).toMatchObject([{ End: 9 }]));
  await expect.element(page.getByText("Rename")).toBeVisible();
});

it("quotes lines of an editable file and drops the selection", async () => {
  const at = await mount(true);
  await at.drag(6, 7);
  await page.getByRole("button", { name: "Quote selection in composer" }).click();
  expect(at.onQuote).toHaveBeenCalledExactlyOnceWith({ Start: 6, End: 7 }, TEXT);
  await expect.element(toolbar()).not.toBeInTheDocument();
  expect(at.notes()).toEqual([]);
});

it("quotes a read-only file's whole selection after its first lines scrolled away", async () => {
  const at = await mount(false);
  await at.drag(2, 3);
  await expect.element(toolbar()).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Comment on selection" }))
    .not.toBeInTheDocument();
  at.scroller.scrollTop = 6_000;
  await vi.waitFor(() => expect(at.row(2)).toBeNull());
  const far = [
    ...at.scroller
      .querySelector("diffs-container")!
      .shadowRoot!.querySelectorAll<HTMLElement>("[data-line]"),
  ].find((row) => row.getBoundingClientRect().top > 100)!;
  const end = Number(far.dataset.line);
  await userEvent.click(far, { modifiers: ["Shift"], position: { x: 30, y: 8 } });
  await page.getByRole("button", { name: "Quote selection in composer" }).click();
  expect(at.onQuote).toHaveBeenCalledExactlyOnceWith({ Start: 2, End: end }, TEXT);
});
