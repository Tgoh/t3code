import { render } from "@solidjs/web";
import { For } from "solid-js";
import { expect, it, onTestFinished } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "../index.css";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./Select";

const MARGIN = 10;

async function open(chosen: number, top: number, count: number) {
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:40px;top:${top}px;width:200px`;
  document.body.append(host);
  const names = Array.from({ length: count }, (_, index) => `Item ${index}`);
  const dispose = render(
    () => (
      <Select value={names[chosen]!} onValueChange={() => {}}>
        <SelectTrigger>
          <SelectValue>{names[chosen]}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          <For each={names}>{(name) => <SelectItem value={name}>{name}</SelectItem>}</For>
        </SelectPopup>
      </Select>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  await userEvent.click(host.querySelector("button")!);
  const positioner = () =>
    document.querySelector<HTMLElement>('[data-slot="select-positioner"][data-side="none"]');
  await expect.poll(positioner).not.toBeNull();
  const list = positioner()!.querySelector<HTMLElement>('[data-slot="select-list"]')!;
  return { box: () => positioner()!.getBoundingClientRect(), list };
}

it("grows up from the bottom as it scrolls down, then scrolls once it fills the height", async () => {
  const view = document.documentElement.clientHeight;
  const { box, list } = await open(0, view - 160, 60);
  const before = box();
  expect(before.bottom).toBeCloseTo(view - MARGIN, 0);
  expect(list.scrollTop).toBe(0);
  list.scrollTop = 50;
  await expect.poll(() => box().height).toBeCloseTo(before.height + 50, -0.5);
  expect(box().bottom).toBeCloseTo(view - MARGIN, 0);
  expect(list.scrollTop).toBe(0);
  list.scrollTop = 10_000;
  await expect.poll(() => box().height).toBeCloseTo(view - 2 * MARGIN, 0);
  expect(list.scrollTop).toBeGreaterThan(0);
});

it("grows down from the top as it scrolls up, until every item shows", async () => {
  const { box, list } = await open(7, 60, 12);
  const before = box();
  expect(before.top).toBeCloseTo(MARGIN, 0);
  const hidden = list.scrollTop;
  expect(hidden).toBeGreaterThan(40);
  list.scrollTop = hidden - 30;
  await expect.poll(() => box().height).toBeCloseTo(before.height + 30, -0.5);
  expect(box().top).toBeCloseTo(MARGIN, 0);
  list.scrollTop = 0;
  await expect.poll(() => list.scrollHeight - list.clientHeight).toBeLessThanOrEqual(1);
});
