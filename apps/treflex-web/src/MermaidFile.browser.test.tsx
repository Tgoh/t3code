import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, expect, it, vi } from "vite-plus/test";

import "./index.css";
import type { IFilePanel } from "./FilePanel";
import { AttachmentPreview } from "./FilePreviewPanel";
import MermaidFile from "./MermaidFile";
import { featureTree } from "./testing/featureTree";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

function mount(text: string) {
  const host = document.createElement("div");
  host.style.cssText = "display:flex;flex-direction:column;width:600px;height:400px";
  document.body.append(host);
  const [shown, setShown] = createSignal(text);
  const { Features } = featureTree();
  cleanups.push(
    render(
      () => (
        <Features>
          <MermaidFile text={shown()} />
        </Features>
      ),
      host,
    ),
  );
  flush();
  return { host, setShown };
}

/** The first diagram of a type loads its chunks, which can take over a second on a slow runner. */
const LOADING = { timeout: 15_000 };
const alertText = (host: HTMLElement) => host.querySelector('[role="alert"]')?.textContent ?? "";

it("draws a diagram in the page's colours, opens it large, and follows a changed file", async () => {
  const { host, setShown } = mount("flowchart LR\nA[Start] --> B[Finish]");
  await vi.waitFor(
    () => expect(host.querySelector("svg")?.textContent).toContain("Start"),
    LOADING,
  );
  const svg = host.querySelector("svg")!;
  expect(svg.getBoundingClientRect().width).toBeGreaterThan(50);
  expect(getComputedStyle(svg).getPropertyValue("--pele-fg")).toBe(
    getComputedStyle(document.documentElement).getPropertyValue("--foreground"),
  );

  host.querySelector<HTMLElement>('[aria-label="Expand diagram"]')!.click();
  await vi.waitFor(() => {
    const image = document.querySelector<HTMLImageElement>("dialog img");
    expect(image?.alt).toBe("Mermaid diagram");
    expect(image?.naturalWidth).toBeGreaterThan(0);
  });
  document.querySelector<HTMLElement>('[aria-label="Close image preview"]')!.click();
  await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());

  setShown("flowchart LR\nA[Changed] --> B");
  await vi.waitFor(() => expect(host.querySelector("svg")?.textContent).toContain("Changed"));
});

it.each([
  'A@{ "img": "//attacker.invalid/pixel.png" }',
  'A["<img src=//attacker.invalid/pixel.png>"]',
])("refuses resource syntax before it lays out %s", async (node) => {
  const requested = vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(() => {});
  cleanups.push(() => requested.mockRestore());
  const { host } = mount(`flowchart LR\n${node}`);
  expect(alertText(host)).toContain("Show Mermaid source");
  expect(host.querySelector("svg")).toBeNull();
  expect(requested).not.toHaveBeenCalled();
});

it("shows a broken diagram's source with what's wrong, and draws it once it's fixed", async () => {
  const { host, setShown } = mount("flowchart LR\nA[[[ -->");
  await vi.waitFor(() => expect(host.textContent).toContain("Unable to render diagram"), LOADING);
  expect(host.querySelector("pre")?.textContent).toContain("A[[[ -->");
  setShown("flowchart LR\nA --> B");
  await vi.waitFor(() => expect(host.querySelector("svg path")).not.toBeNull());
  expect(host.textContent).not.toContain("Unable to render diagram");
});

it("typesets maths, and keeps active TeX out of the page", async () => {
  const { host } = mount(
    'flowchart LR\nA["$$\\frac{a}{b}$$"] --> B["$$\\href{javascript:alert(1)}{x}$$"]',
  );
  await vi.waitFor(() => expect(host.querySelector("svg math mfrac")).not.toBeNull(), LOADING);
  expect(host.querySelector("svg a, svg [href], svg annotation, svg script")).toBeNull();
});

it("switches a Mermaid attachment between its diagram and its source", async () => {
  const text = "flowchart LR\nA --> B";
  const { Features } = featureTree();
  const panel = {
    Source: {
      Kind: "attachment",
      Id: "a-1",
      Name: "diagram.mmd",
      MimeType: "text/vnd.mermaid",
      SizeBytes: text.length,
    },
    Read: { Kind: "attachment", Text: text, Truncated: false },
  } as unknown as IFilePanel;
  const host = document.createElement("div");
  host.style.cssText = "display:flex;flex-direction:column;width:600px;height:400px";
  document.body.append(host);
  cleanups.push(
    render(
      () => (
        <Features>
          <AttachmentPreview panel={panel} />
        </Features>
      ),
      host,
    ),
  );
  flush();
  const press = (label: string) =>
    host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!.click();
  await vi.waitFor(() => expect(host.querySelector("svg.pele, .pele svg")).not.toBeNull(), LOADING);
  press("Show Mermaid source");
  await vi.waitFor(() => expect(host.querySelector("svg.pele, .pele svg")).toBeNull());
  press("Show rendered diagram");
  await vi.waitFor(() => expect(host.querySelector("svg.pele, .pele svg")).not.toBeNull());
});
