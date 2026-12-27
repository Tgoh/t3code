import { afterEach, expect, it, onTestFinished, vi } from "vite-plus/test";

import { type IChipStage, watchChipStage } from "./composerChipStage";

afterEach(() => document.body.replaceChildren());

/** A row laid out as the composer's: a spacer, a truncating model name, the chip and a send button. */
function mount(width: number) {
  const row = document.createElement("div");
  row.style.cssText = `display:flex;gap:4px;padding:0 8px;width:${width}px;box-sizing:border-box`;
  row.innerHTML = `
    <span style="flex:1 1 0%"></span>
    <button style="display:flex;min-width:0;padding:0;border:0"><span class="text-ellipsis" style="overflow:hidden;white-space:nowrap;min-width:0"><i style="display:inline-block;width:120px"></i></span></button>
    <button id="chip" style="display:inline-flex;flex:none;position:relative;overflow:hidden;gap:6px;padding:0 8px;border:0;white-space:nowrap"><svg style="width:16px;height:16px;flex:none"></svg><span data-chip-label><i style="display:inline-block;width:100px"></i></span></button>
    <button style="flex:none;width:28px;margin-left:5px;padding:0;border:0"></button>`;
  document.body.append(row);
  const chip = row.querySelector<HTMLElement>("#chip")!;
  const label = chip.querySelector<HTMLElement>("[data-chip-label]")!;
  let stage: IChipStage | null = null;
  const stop = watchChipStage(chip, (next) => {
    stage = next;
    label.style.cssText = next === "label" ? "" : "position:absolute;visibility:hidden";
  });
  onTestFinished(() => stop?.());
  return { row, stage: () => stage };
}

// Beside the chip: 16 padding, 120 model, 28 + 5 send, 12 gaps. The chip needs 138 labelled.
it("drops the label, then the icon, as the row narrows, and brings them back", async () => {
  const at = mount(400);
  for (const [width, stage] of [
    [320, "label"],
    [318, "icon"],
    [214, "icon"],
    [212, "more"],
    [100, "more"],
    [214, "icon"],
    [320, "label"],
  ] as const) {
    at.row.style.width = `${width}px`;
    await vi.waitFor(() => expect([width, at.stage()]).toEqual([width, stage]));
  }
});

it("measures again when a control joins the row", async () => {
  const at = mount(320);
  await vi.waitFor(() => expect(at.stage()).toBe("label"));
  const mic = document.createElement("button");
  mic.style.cssText = "flex:none;width:28px;padding:0;border:0";
  at.row.append(mic);
  await vi.waitFor(() => expect(at.stage()).toBe("icon"));
});
