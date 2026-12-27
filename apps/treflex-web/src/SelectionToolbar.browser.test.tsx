import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import { SelectionToolbar, visiblePlacement } from "./SelectionToolbar";

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

const toolbar = () => page.getByRole("toolbar", { name: "Selection actions" });

async function mount(options: { comment: boolean }) {
  await page.viewport(900, 700);
  const [container, setContainer] = createSignal<HTMLDivElement>();
  const [disabled, setDisabled] = createSignal(false);
  const [resetKey, setResetKey] = createSignal(0);
  const onQuote = vi.fn<(selected: string) => void>();
  const onComment = vi.fn<(selected: string) => void>();
  const root = document.body.appendChild(document.createElement("div"));
  disposers.push(
    render(
      () => (
        <>
          <div ref={setContainer} style={{ height: "300px", "margin-top": "100px" }}>
            <p>first words here</p>
          </div>
          <button type="button">Elsewhere</button>
          <SelectionToolbar
            container={container()}
            disabled={disabled()}
            resetKey={resetKey()}
            resolve={() => {
              const selection = getSelection();
              const bounds = container()?.getBoundingClientRect();
              if (selection === null || selection.isCollapsed || bounds === undefined) return null;
              const rects = [...selection.getRangeAt(0).getClientRects()];
              const placement = visiblePlacement(bounds, rects);
              return placement && { Selected: selection.toString().trim(), Placement: placement };
            }}
            onQuote={onQuote}
            onComment={options.comment ? onComment : undefined}
          />
        </>
      ),
      root,
    ),
  );
  flush();
  return { onQuote, onComment, setDisabled, setResetKey };
}

const select = () => page.getByText("first words here").dblClick({ position: { x: 5, y: 8 } });

it("offers Quote and Comment beside a selection, and hands over what's selected", async () => {
  const { onQuote, onComment } = await mount({ comment: true });
  await select();
  await expect.element(toolbar()).toBeVisible();
  const words = page.getByText("first words here").element().getBoundingClientRect();
  const at = toolbar().element().getBoundingClientRect();
  expect(at.top >= words.bottom - 4 || at.bottom <= words.top + 4).toBe(true);

  await page.getByRole("button", { name: "Quote selection in composer" }).click();
  expect(onQuote).toHaveBeenCalledExactlyOnceWith("first");
  await expect.element(toolbar()).not.toBeInTheDocument();

  await select();
  await page.getByRole("button", { name: "Comment on selection" }).click();
  expect(onComment).toHaveBeenCalledExactlyOnceWith("first");
});

it("goes away on Escape, a press elsewhere, a new reset key and while disabled", async () => {
  const { setDisabled, setResetKey } = await mount({ comment: false });
  await select();
  await expect.element(toolbar()).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Comment on selection" }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(toolbar()).not.toBeInTheDocument();

  await select();
  await expect.element(toolbar()).toBeVisible();
  await page.getByRole("button", { name: "Elsewhere" }).click();
  await expect.element(toolbar()).not.toBeInTheDocument();

  await select();
  await expect.element(toolbar()).toBeVisible();
  setResetKey(1);
  await expect.element(toolbar()).not.toBeInTheDocument();

  await select();
  await expect.element(toolbar()).toBeVisible();
  setDisabled(true);
  await expect.element(toolbar()).not.toBeInTheDocument();
});
