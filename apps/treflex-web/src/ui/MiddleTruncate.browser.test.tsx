import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { expect, it } from "vite-plus/test";

import "../index.css";
import { MiddleTruncate } from "./MiddleTruncate";

it("cuts a long name after a whole letter, with its end right behind, and only while it overflows", async () => {
  const host = document.createElement("div");
  host.style.cssText = "width:140px;font:14px monospace";
  document.body.append(host);
  const [value, setValue] = createSignal("treflex/feat-sidebar-remaining-1bb7c767");
  const dispose = render(() => <MiddleTruncate value={value()} />, host);
  flush();
  const parts = () => host.querySelectorAll<HTMLElement>("span > span");
  const cut = () => parts()[0]!.hasAttribute("data-overflow");
  await expect.poll(cut).toBe(true);
  const [head, tail] = parts();
  const letter = tail!.scrollWidth / (tail!.textContent!.length + 1);
  const shown = tail!.getBoundingClientRect().left - head!.getBoundingClientRect().left;
  expect(shown % letter).toBeCloseTo(0, 0);
  expect(host.scrollWidth).toBeLessThanOrEqual(140);

  setValue("treflex/fix-1bb7c767");
  flush();
  host.style.width = "600px";
  await expect.poll(cut).toBe(false);
  expect(parts()[1]!.style.translate).toBe("");
  dispose();
  host.remove();
});
