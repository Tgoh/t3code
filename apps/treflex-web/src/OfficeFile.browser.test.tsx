import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { implementation } from "treflex";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "./index.css";
import type { IFilePanel } from "./FilePanel";
import { AttachmentPreview } from "./FilePreviewPanel";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { featureTree } from "./testing/featureTree";
import { slidesFile, wordFile, workbookFile } from "./testing/officeFiles";

const machine = vi.hoisted(() => ({ local: true }));
vi.mock("@t3tools/shared/hostClassification", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isLocalLoopbackHost: () => machine.local,
}));

const LOADING = { timeout: 8_000 };
/** The first page of an Office file waits for its engine to compile, tens of megabytes for Word. */
const ENGINE = { timeout: 14_000 };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  machine.local = true;
});

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const output = (data: Record<string, string>) => ({ output_type: "display_data", data });
const code = (source: string, outputs: object[] = []) => ({ cell_type: "code", source, outputs });
const markdown = (source: string) => ({ cell_type: "markdown", source });
const notebook = (cells: object[]) =>
  JSON.stringify({ nbformat: 4, metadata: { language_info: { name: "python" } }, cells });

/** Opens an attachment that downloads as `body`, and returns the preview and its close. */
function open(name: string, body: string | Uint8Array<ArrayBuffer>, sizeBytes = body.length) {
  const address = "https://files.example.test/";
  const original = globalThis.fetch;
  const requested: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    requested.push(String(input));
    return String(input).startsWith(address) ? new Response(body) : original(input, init);
  });
  const { Features } = featureTree(
    {},
    {
      implementations: [
        implementation(assetUrlEffect, () => ({
          Url: `${address}${name}`,
          FileRevision: "a",
          ExpiresAt: Number.MAX_SAFE_INTEGER,
        })),
      ],
    },
  );
  const panel = {
    Source: { Kind: "attachment", Id: name, Name: name, MimeType: "", SizeBytes: sizeBytes },
    Read: null,
  } as unknown as IFilePanel;
  const host = document.createElement("div");
  host.style.cssText = "display:flex;flex-direction:column;width:600px;height:500px";
  document.body.append(host);
  const dispose = render(
    () => (
      <Features>
        <AttachmentPreview panel={panel} />
      </Features>
    ),
    host,
  );
  const close = () => {
    dispose();
    host.remove();
  };
  cleanups.push(close);
  flush();
  return { host, close, requested };
}

const cells = (host: HTMLElement) => host.querySelectorAll<HTMLElement>("[data-notebook-cell]");

it("shows a notebook's cells and saved outputs, and nothing in it runs, loads or links", async () => {
  const { host, requested } = open(
    "report.ipynb",
    notebook([
      markdown(
        "# Results\n\n[site](https://example.test/) ![pic](https://example.test/a.png)\n\n<b>raw</b>",
      ),
      code("def plot():\n    return 1\n", [
        output({
          "text/html":
            '<table><tr><td>Total</td></tr></table><script>parent.document.title = "ran"</script><img src="https://example.test/b.png" onerror="parent.document.title = \'ran\'"><a href="https://example.test/">out</a>',
        }),
        output({ "image/png": PIXEL, "text/plain": "a chart" }),
        { output_type: "stream", text: "done\n" },
      ]),
    ]),
  );
  document.title = "untouched";
  await vi.waitFor(() => expect(host.textContent).toContain("2 cells · python · "), LOADING);
  expect(host.textContent).toContain("Saved outputs only. Code is never executed.");

  const [first, second] = cells(host);
  expect(first!.querySelector("h1")?.textContent).toBe("Results");
  expect(first!.textContent).toContain("site");
  expect(first!.querySelector("a, img, b")).toBeNull();

  const source = await vi.waitFor(() => {
    const found = second!.querySelector("diffs-container")!;
    expect(found?.shadowRoot?.textContent).toContain("def plot");
    return found;
  }, LOADING);
  await vi.waitFor(() =>
    expect(source.closest(".file-preview-virtualizer")!.getBoundingClientRect().height).toBe(
      Math.ceil(source.getBoundingClientRect().height),
    ),
  );
  expect(second!.querySelector("pre")?.textContent).toContain("done");
  expect(second!.querySelector<HTMLImageElement>("img")?.src).toBe(
    `data:image/png;base64,${PIXEL}`,
  );

  const frame = await vi.waitFor(() => {
    const found = second!.querySelector("iframe")!;
    expect(found?.contentDocument?.querySelector("td")?.textContent).toBe("Total");
    return found;
  }, LOADING);
  expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
  expect(frame.contentDocument!.querySelector("script, img, a")).toBeNull();
  await vi.waitFor(() =>
    expect(frame.getBoundingClientRect().height).toBe(
      Math.ceil(frame.contentDocument!.body.getBoundingClientRect().height),
    ),
  );
  expect(document.title).toBe("untouched");
  expect(requested.filter((url) => url.startsWith("https://example.test"))).toEqual([]);
});

it("shows long notebooks a part at a time, and reopens one where it was left", async () => {
  const body = notebook(Array.from({ length: 45 }, (_, at) => markdown(`Paragraph ${at + 1}`)));
  const first = open("long.ipynb", body);
  await page.getByRole("button", { name: "Show more cells (25 remaining)" }).click();
  await vi.waitFor(() => expect(cells(first.host)).toHaveLength(40));
  const scroller = cells(first.host)[0]!.closest<HTMLElement>(".overflow-auto")!;
  const past = (host: HTMLElement) =>
    cells(host)[29]!.getBoundingClientRect().top - host.getBoundingClientRect().top;
  scroller.scrollTop = cells(first.host)[29]!.offsetTop - 40;
  await vi.waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(500));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const left = past(first.host);
  first.close();

  const again = open("long.ipynb", body);
  await vi.waitFor(() => expect(cells(again.host)).toHaveLength(40), LOADING);
  await vi.waitFor(() => expect(Math.abs(past(again.host) - left)).toBeLessThan(2));
});

it("offers to load a notebook over the limit, and says what's wrong with a broken one", async () => {
  machine.local = false;
  const { host, requested, close } = open(
    "big.ipynb",
    notebook([markdown("Big")]),
    9 * 1024 * 1024,
  );
  await expect.element(page.getByText("This file is too large to preview."), LOADING).toBeVisible();
  await expect.element(page.getByText("9.0 MB").first()).toBeVisible();
  expect(requested).toEqual([]);
  await page.getByRole("button", { name: "Load anyway" }).click();
  await vi.waitFor(() => expect(host.textContent).toContain("1 cell · python · "), LOADING);
  close();

  open("old.ipynb", JSON.stringify({ nbformat: 3, worksheets: [] }));
  await expect.element(page.getByText("No preview for this file"), LOADING).toBeVisible();
  await expect
    .element(page.getByText(/Preview supports version 4 notebooks with up to 500 cells\. Save it/))
    .toBeVisible();
});

const pageOf = (host: HTMLElement, label: string) =>
  host.querySelector<HTMLElement>(`[role="group"][aria-label="${label}"]`)!;
/** A canvas nothing has painted is 300 wide. */
const drawn = (host: HTMLElement, label: string) =>
  ![0, 300].includes(pageOf(host, label).querySelector("canvas")!.width);
/** How far a page's top is below its scroller's. */
const below = (host: HTMLElement, label: string) =>
  pageOf(host, label).getBoundingClientRect().top -
  host.querySelector(".overflow-auto")!.getBoundingClientRect().top;

it("draws a Word file's pages with text to select, and follows its links", async () => {
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  const parts = Array.from({ length: 12 }, (_, at) => `Body of part ${at + 1}.`);
  const { host } = open("report.docx", wordFile(parts, "https://example.test/site"));
  await vi.waitFor(() => expect(host.textContent).toContain("12 pages · Fit to width"), ENGINE);
  await vi.waitFor(() => expect(drawn(host, "Page 1")).toBe(true), ENGINE);
  await vi.waitFor(() => expect(pageOf(host, "Page 1").textContent).toContain("Body of part 1."));
  await vi.waitFor(() => expect(drawn(host, "Page 12")).toBe(false));
  expect(pageOf(host, "Page 12").textContent).toBe("");

  await page.getByRole("link", { name: "https://example.test/site" }).click();
  expect(opened).toHaveBeenCalledWith("https://example.test/site", "_blank", "noopener,noreferrer");
  await page.getByRole("link", { name: "Jump to the end" }).click();
  await vi.waitFor(() => expect(drawn(host, "Page 12")).toBe(true), LOADING);
  expect(below(host, "Page 12")).toBeLessThan(200);
  await vi.waitFor(() => expect(drawn(host, "Page 1")).toBe(false));
});

it("asks for a Word file's password", async () => {
  const locked = await fetch(
    new URL("../../web/test/fixtures/file-passwords/locked.docx", import.meta.url),
  );
  const { host } = open("locked.docx", new Uint8Array(await locked.arrayBuffer()));
  await page.getByLabelText("File password").fill("wrong");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect.element(page.getByText("Incorrect password. Try again."), LOADING).toBeVisible();
  await page.getByLabelText("File password").fill("open me");
  await page.getByRole("button", { name: "Unlock" }).click();
  await vi.waitFor(() => expect(host.textContent).toContain("Unlocked Word"), ENGINE);
});

it("draws slides with their notes, and steps through them", async () => {
  const { host } = open(
    "deck.pptx",
    slidesFile([
      { Title: "Opening", Colour: "1F3864", Notes: "Welcome everyone." },
      { Title: "Backup", Colour: "217346", Hidden: true },
      { Title: "Results", Colour: "5B2C6F" },
      { Title: "Questions", Colour: "444444" },
    ]),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("4 slides · Fit to width"), ENGINE);
  await vi.waitFor(() => expect(drawn(host, "Slide 1")).toBe(true), ENGINE);
  await expect.element(page.getByRole("note", { name: "Speaker notes" })).toBeVisible();
  expect(pageOf(host, "Slide 2").parentElement!.textContent).toContain("Hidden slide");

  const next = page.getByRole("button", { name: "Next slide" });
  await next.click();
  await next.click();
  await expect.element(page.getByText("Slide 3 of 4")).toBeVisible();
  await vi.waitFor(() => expect(Math.abs(below(host, "Slide 3") - 24)).toBeLessThan(2));
  await next.click();
  await expect.element(page.getByText("Slide 4 of 4")).toBeVisible();
  await expect.element(next).toBeDisabled();
  host.querySelector(".overflow-auto")!.scrollTo({ top: 0 });
  await expect.element(page.getByText("Slide 1 of 4")).toBeVisible();
});

it("shows a workbook's sheets, moves by key, copies cells and follows a link between sheets", async () => {
  const { host } = open(
    "budget.xlsx",
    workbookFile([
      {
        Name: "Summary",
        Links: { A3: "Costs!B40" },
        Rows: [
          ["Team", "Budget"],
          ["North", 1200],
          ["See costs", 7],
        ],
      },
      { Name: "Costs", Rows: Array.from({ length: 60 }, (_, at) => [`Item ${at + 1}`, at * 2]) },
    ]),
  );
  const grid = (name: string) => page.getByRole("grid", { name });
  await expect.element(grid("Summary"), ENGINE).toBeVisible();
  const active = () => {
    const id = host.querySelector('[role="grid"]')!.getAttribute("aria-activedescendant")!;
    return document.getElementById(id)?.textContent;
  };
  await vi.waitFor(() => expect(active()).toBe("Team"), ENGINE);
  const sheet = grid("Summary").element() as HTMLElement;
  sheet.focus();
  const press = (key: string, options: KeyboardEventInit = {}) =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }),
    );
  press("ArrowDown");
  press("ArrowRight", { shiftKey: true });
  await vi.waitFor(() => expect(active()).toBe("1200"));
  const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  press("c", { ctrlKey: true, code: "KeyC" });
  await vi.waitFor(() => expect(copied).toHaveBeenCalledWith("North\t1200"));

  press("Home");
  press("ArrowDown");
  await vi.waitFor(() => expect(active()).toBe("See costs"));
  press("Enter");
  await expect.element(grid("Costs"), LOADING).toBeVisible();
  await vi.waitFor(() => expect(active()).toBe("78"), LOADING);
  expect(grid("Costs").element().scrollTop).toBeGreaterThan(0);
  expect(document.activeElement).toBe(grid("Costs").element());

  await page.getByRole("tab", { name: "Summary" }).click();
  await expect.element(grid("Summary"), LOADING).toBeVisible();
  await expect
    .element(page.getByRole("tab", { name: "Summary" }))
    .toHaveAttribute("aria-selected", "true");
});
