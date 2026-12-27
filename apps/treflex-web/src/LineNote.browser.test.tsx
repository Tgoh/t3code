import { CodeView } from "@pierre/diffs";
import { render } from "@solidjs/web";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import { LineNote, LineNoteDraft } from "./LineNote";
import { createNoteSlots } from "./lineNoteSlots";

interface INote {
  Id: string;
  Kind: "draft" | "note";
  Label: string;
}

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

const text = Array.from({ length: 400 }, (_, at) => `line ${at + 1}`).join("\n");
const box = () => page.getByRole("textbox", { name: /Comment on lines/ });

/** A file with notes on it, as the file and diff panels draw them. */
async function mount(notes: INote[], lineNumber = 3) {
  await page.viewport(900, 700);
  const opened = new Set<string>();
  const [draft, setDraft] = createSignal("");
  let slots!: ReturnType<typeof createNoteSlots<INote>>;
  let host!: HTMLDivElement;
  const root = document.body.appendChild(document.createElement("div"));
  const takesFocus = (id: string) => {
    if (opened.has(id)) return false;
    opened.add(id);
    return true;
  };
  const dispose = render(() => {
    slots = createNoteSlots<INote>({ key: (note) => note.Id });
    return (
      <>
        <div ref={host} style={{ height: "400px", overflow: "auto" }} />
        <slots.Notes>
          {(note) => (
            <Show when={note().Kind === "draft"} fallback={<LineNote text={note().Label} />}>
              <LineNoteDraft
                rangeLabel={note().Label}
                text={draft()}
                onTextChange={setDraft}
                onComment={() => {}}
                onCancel={() => {}}
                focusOnMount={takesFocus(note().Id)}
              />
            </Show>
          )}
        </slots.Notes>
      </>
    );
  }, root);
  const view = new CodeView<INote, undefined>({
    disableFileHeader: true,
    renderAnnotation: (annotation) => slots.element(annotation.metadata),
  });
  let version = 0;
  const show = (shown: INote[]) => {
    version += 1;
    view.setItems([
      {
        id: "file",
        type: "file",
        file: { name: "a.txt", contents: text },
        annotations: shown.map((metadata) => ({ lineNumber, metadata })),
        version,
      },
    ]);
    view.render(true);
    flush();
  };
  view.setup(host);
  show(notes);
  disposers.push(() => {
    view.cleanUp();
    dispose();
  });
  return { host, show, draft, view };
}

it("keeps a note being written, and its caret, when its annotation is made again", async () => {
  const { show, draft } = await mount([{ Id: "a", Kind: "draft", Label: "L3" }]);
  await expect.element(box()).toHaveFocus();
  await userEvent.keyboard("ab{ArrowLeft}");
  const before = box().element();

  show([{ Id: "a", Kind: "draft", Label: "L2 to L3" }]);
  await expect
    .element(page.getByRole("textbox", { name: "Comment on lines L2 to L3" }))
    .toHaveFocus();
  expect(box().element()).toBe(before);
  await userEvent.keyboard("-");
  expect(draft()).toBe("a-b");

  show([{ Id: "a", Kind: "note", Label: "the note" }]);
  await expect.element(page.getByText("the note")).toBeVisible();
  await expect.element(box()).not.toBeInTheDocument();
});

it("draws a note again when its lines scroll back, without taking the focus", async () => {
  const { host, draft, view } = await mount([{ Id: "a", Kind: "draft", Label: "L3" }]);
  await expect.element(box()).toHaveFocus();
  await userEvent.keyboard("kept");
  view.scrollTo({ type: "line", id: "file", lineNumber: 390, align: "center" });
  await expect.element(box()).not.toBeInTheDocument();
  expect(host.scrollTop).toBeGreaterThan(1000);

  view.scrollTo({ type: "line", id: "file", lineNumber: 1, align: "start" });
  await expect.element(box()).toHaveValue("kept");
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  await expect.element(box()).not.toHaveFocus();
  expect(draft()).toBe("kept");
});

it("brings a note opened at the bottom edge into view", async () => {
  const { host } = await mount([{ Id: "a", Kind: "draft", Label: "L18" }], 18);
  await expect.element(box()).toHaveFocus();
  const card = document.querySelector("[data-line-note]")!.getBoundingClientRect();
  expect(card.bottom).toBeLessThanOrEqual(host.getBoundingClientRect().bottom + 1);
  expect(host.scrollTop).toBeGreaterThan(0);
});

it("keeps the box in view when a keyboard takes the bottom of the panel", async () => {
  const { host } = await mount([{ Id: "a", Kind: "draft", Label: "L3" }]);
  await expect.element(box()).toHaveFocus();
  host.style.height = "140px";
  await vi.waitFor(() => {
    const card = document.querySelector("[data-line-note]")!.getBoundingClientRect();
    expect(card.bottom).toBeLessThanOrEqual(host.getBoundingClientRect().bottom + 1);
  });
  expect(host.scrollTop).toBeGreaterThan(0);
});

it("sends, quotes and cancels a note, keeping its Escape from the app", async () => {
  const onComment = vi.fn();
  const onQuote = vi.fn();
  const onCancel = vi.fn();
  const onAppKey = vi.fn();
  const [value, setValue] = createSignal("");
  const root = document.body.appendChild(document.createElement("div"));
  window.addEventListener("keydown", onAppKey);
  disposers.push(
    () => window.removeEventListener("keydown", onAppKey),
    render(
      () => (
        <LineNoteDraft
          rangeLabel="L3"
          text={value()}
          onTextChange={setValue}
          onComment={onComment}
          onQuote={onQuote}
          onCancel={onCancel}
        />
      ),
      root,
    ),
  );
  await expect.element(box()).toHaveFocus();
  await expect.element(page.getByRole("button", { name: "Comment" })).toBeDisabled();
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  expect(onComment).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Quote" }).click();
  expect(onQuote).toHaveBeenLastCalledWith("");

  await box().fill("  why?  ");
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  expect(onComment).toHaveBeenLastCalledWith("why?");
  onAppKey.mockClear();
  await userEvent.keyboard("{Escape}");
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onAppKey).not.toHaveBeenCalled();
});
