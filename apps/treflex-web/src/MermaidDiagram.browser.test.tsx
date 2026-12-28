import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";

import "./index.css";
import { Markdown } from "./Markdown";
import { featureTree } from "./testing/featureTree";

vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => undefined }));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

const LOADING = { timeout: 15_000 };
const DIAGRAM = "```mermaid\nflowchart LR\nA[Start] --> B[Finish]\n```";

function mount(text: string, tree = featureTree({ Session: { CodeWrap: {}, DiagramSource: {} } })) {
  const host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
  const [shown, setShown] = createSignal(text);
  const [streaming, setStreaming] = createSignal(true);
  const dispose = render(
    () => (
      <tree.Features>
        <Markdown text={shown()} fromUser={false} id="item-1" streaming={streaming()} />
      </tree.Features>
    ),
    host,
  );
  cleanups.push(dispose);
  flush();
  const svg = () => host.querySelector("svg.pele, .pele svg");
  const press = (label: string) =>
    host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!.click();
  return { host, setShown, setStreaming, dispose, svg, press };
}

it("draws a diagram whose fence never closes once the reply ends", async () => {
  const { host, setStreaming, svg } = mount("```mermaid\nflowchart LR\nA[Start] --> B[Finish]");
  expect(host.querySelector("pre")?.textContent).toContain("A[Start] -->");
  setStreaming(false);
  await vi.waitFor(() => expect(svg()?.textContent).toContain("Finish"), LOADING);
});

it("draws a message's diagram once its fence closes, and leaves it alone as more text streams", async () => {
  const { host, setShown, svg } = mount("```mermaid\nflowchart LR\nA[Start] -->");
  expect(host.querySelector("pre")?.textContent).toContain("A[Start] -->");
  expect(host.querySelector('[aria-label="Show code"]')).toBeNull();

  setShown(DIAGRAM);
  await vi.waitFor(() => expect(svg()?.textContent).toContain("Finish"), LOADING);
  expect(host.querySelector("pre")).toBeNull();
  const drawn = svg();

  setShown(`${DIAGRAM}\n\nMore text`);
  flush();
  setShown(`${DIAGRAM}\n\nMore text, and more`);
  await vi.waitFor(() => expect(host.textContent).toContain("and more"));
  expect(svg()).toBe(drawn);
});

it("keeps a block on its code when its row mounts again, and redraws a diagram without a gap", async () => {
  const tree = featureTree({ Session: { CodeWrap: {}, DiagramSource: {} } });
  const first = mount(DIAGRAM, tree);
  await vi.waitFor(() => expect(first.svg()).not.toBeNull(), LOADING);
  first.dispose();

  const second = mount(DIAGRAM, tree);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(second.svg()).not.toBeNull();
  second.press("Show code");
  await vi.waitFor(() => expect(second.host.querySelector("pre")).not.toBeNull());
  second.dispose();

  const third = mount(DIAGRAM, tree);
  expect(third.svg()).toBeNull();
  expect(third.host.querySelector("pre")?.textContent).toContain("A[Start]");
  third.press("Show diagram");
  await vi.waitFor(() => expect(third.svg()).not.toBeNull());
});

it("requests nothing a message's diagram names", async () => {
  const requested = vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(() => {});
  cleanups.push(() => requested.mockRestore());
  const { host } = mount(
    '```mermaid\nflowchart LR\nA["<img src=//attacker.invalid/a.png>"] --> B\nC@{ img: "//attacker.invalid/b.png" }\nclick B "https://attacker.invalid"\n```',
  );
  const settled = () =>
    host.querySelector("svg.pele, .pele svg") !== null ||
    host.textContent?.includes("Unable to render diagram");
  await vi.waitFor(() => expect(settled()).toBe(true), LOADING);
  expect(requested).not.toHaveBeenCalled();
  expect(host.querySelector("svg.pele a, svg.pele image, .pele a, .pele image, img")).toBeNull();
});
