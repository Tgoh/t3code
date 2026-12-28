import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { implementation } from "treflex";
import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "./index.css";
import type { IFilePanel } from "./FilePanel";
import { AttachmentPreview } from "./FilePreviewPanel";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
// The preview imports these two lazily, which would count against the first test's wait.
import "./NotebookView";
import "./OfficeFile";
import { startOfficeWorker } from "./stockFiles";
import { startDiffWorkers } from "./testing/diffWorkers";
import { featureTree } from "./testing/featureTree";
import {
  bookFile,
  openDocumentFile,
  openSheet,
  silentWav,
  slidesFile,
  wordFile,
  workbookFile,
} from "./testing/officeFiles";

startDiffWorkers("light");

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

// The worker's modules load on its first use, which would count against the first test's wait.
beforeAll(async () => {
  const worker = startOfficeWorker();
  await new Promise((resolve, reject) => {
    worker.addEventListener("message", resolve);
    worker.addEventListener("error", reject);
    const { buffer } = new TextEncoder().encode(notebook([]));
    worker.postMessage({ type: "open", kind: "notebook", bytes: buffer }, [buffer]);
  });
  worker.terminate();
});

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

it("shows a rich text file's pages in a frame that can do nothing, at a chosen size", async () => {
  const { host } = open(
    "memo.rtf",
    new TextEncoder().encode(
      String.raw`{\rtf1\ansi {\b First <script>} part\par\page Second part\par}`,
    ),
  );
  await expect.element(page.getByText("Page 1 of 2"), LOADING).toBeVisible();
  const frame = () => host.querySelector("iframe")!;
  expect(frame().getAttribute("sandbox")).toBe("");
  expect(frame().srcdoc).toContain("First &lt;script&gt;");
  expect(frame().srcdoc).toContain("default-src 'none'");
  await page.getByRole("button", { name: "Increase reading size" }).click();
  expect(frame().srcdoc).toContain("--zoom: 1.25;");

  const steps = history.length;
  const secondPageLoaded = new Promise<void>((resolve) => {
    const onLoad = ({ target }: Event) => {
      if (target instanceof HTMLIFrameElement && target.srcdoc.includes("Second part")) resolve();
    };
    host.addEventListener("load", onLoad, { capture: true });
  });
  await page.getByRole("button", { name: "Next page" }).click();
  await expect.element(page.getByText("Page 2 of 2")).toBeVisible();
  expect(frame().srcdoc).toContain("Second part");
  expect(frame().srcdoc).not.toContain("First");
  expect(frame().srcdoc).toContain("--zoom: 1.25;");
  await secondPageLoaded;
  expect(history.length).toBe(steps);
});

it("steps through an OpenDocument deck's slides", async () => {
  const slide = (text: string) =>
    `<draw:page><draw:frame><draw:text-box><text:p>${text}</text:p></draw:text-box></draw:frame></draw:page>`;
  const { host } = open(
    "talk.odp",
    openDocumentFile("presentation", slide("Opening words") + slide("Closing words")),
  );
  await expect.element(page.getByText("Slide 1 of 2"), LOADING).toBeVisible();
  expect(host.querySelector("iframe")!.srcdoc).toContain("Opening words");
  await page.getByRole("button", { name: "Next slide" }).click();
  await expect.element(page.getByText("Slide 2 of 2")).toBeVisible();
  expect(host.querySelector("iframe")!.srcdoc).toContain("Closing words");
});

it("asks for an OpenDocument file's password", async () => {
  const locked = await fetch(
    new URL("../../web/test/fixtures/file-passwords/locked.odt", import.meta.url),
  );
  const { host } = open("locked.odt", new Uint8Array(await locked.arrayBuffer()));
  await page.getByLabelText("File password").fill("open me");
  await page.getByRole("button", { name: "Unlock" }).click();
  await vi.waitFor(() => expect(host.querySelector("iframe")).not.toBeNull(), LOADING);
  expect(host.textContent).toContain("1 page · ");
});

it("shows an OpenDocument spreadsheet's values under their own addresses, and copies a sheet", async () => {
  const { host } = open(
    "costs.ods",
    openDocumentFile(
      "spreadsheet",
      openSheet("Costs", [
        ["Item", "Cost"],
        null,
        ...Array.from({ length: 100 }, (_, at) => [`Item ${at + 1}`, String(at * 2)]),
      ]) + openSheet("Teams", [["North"], ["South"]]),
    ),
  );
  await expect
    .element(page.getByText(/Sheet 1 of 2 · 101 rows · 2 columns · /), LOADING)
    .toBeVisible();
  const table = () => host.querySelector<HTMLElement>('[role="table"]')!;
  const rows = () =>
    [...table().querySelectorAll('[role="row"]')].map((row) =>
      [...row.children].map((cell) => cell.textContent).filter(Boolean),
    );
  await vi.waitFor(() =>
    expect(rows().slice(0, 3)).toEqual([
      ["A", "B"],
      ["1", "Item", "Cost"],
      ["3", "Item 1", "0"],
    ]),
  );
  const key = (init: KeyboardEventInit) =>
    table().dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  key({ key: "End" });
  await vi.waitFor(() => expect(rows().at(-1)).toEqual(["102", "Item 100", "198"]));

  const mac = navigator.platform.startsWith("Mac");
  key({ key: "a", ctrlKey: !mac, metaKey: mac });
  const clipboard = new DataTransfer();
  await vi.waitFor(() => {
    table().dispatchEvent(
      new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: clipboard }),
    );
    expect(clipboard.getData("text/plain").split(/\r?\n/)).toHaveLength(101);
  });

  await page.getByRole("button", { name: "Next sheet" }).click();
  await vi.waitFor(() => expect(rows()).toEqual([["A"], ["1", "North"], ["2", "South"]]));
});

/** The loaded chapter's document, once it holds `text`. */
const chapter = (host: HTMLElement, text: string) =>
  vi.waitFor(() => {
    const inner = host.querySelector("iframe")?.contentDocument;
    expect(inner?.body?.textContent).toContain(text);
    expect(inner!.readyState).toBe("complete");
    return inner!;
  }, LOADING);
const button = (name: string) => page.getByRole("button", { name, exact: true });

it("reads a book by its chapters, contents and links, and nothing in it runs or loads", async () => {
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  const { host } = open(
    "guide.epub",
    bookFile([
      {
        Title: "Start",
        Body: `<h1 onclick="parent.document.title = 'ran'">Welcome</h1><script>parent.document.title = "ran"</script><p><a href="c2.xhtml#deep">Go deeper</a> <a href="c3.xhtml">Note</a> <a href="https://example.test/">Site</a></p><img src="https://example.test/a.png"/>`,
      },
      {
        Title: "Middle",
        Body: `<p>Top of the middle</p><div style="height: 3000px"></div><p id="deep">Deep passage</p><div style="height: 3000px"></div>`,
      },
      { Title: null, Body: "<h1>A side note</h1>", Linear: false },
      { Title: "End", Body: "<p>The last words</p>" },
    ]),
  );
  document.title = "untouched";
  const first = await chapter(host, "Welcome");
  expect(host.querySelector("iframe")!.getAttribute("sandbox")).toBe("allow-same-origin");
  expect(first.querySelector("script, [onclick], [src]")).toBeNull();
  await expect.element(button("Previous chapter")).toBeDisabled();
  expect(host.textContent).toContain("Chapter 1 of 4 · ");

  const frame = () => page.frameLocator(page.getByTitle(/^guide\.epub: /));
  await frame().getByText("Welcome").click();
  expect(document.title).toBe("untouched");
  await frame().getByRole("link", { name: "Site" }).click();
  expect(opened).toHaveBeenCalledWith("https://example.test/", "_blank", "noopener,noreferrer");

  await button("Increase reading size").click();
  expect(first.documentElement.style.getPropertyValue("zoom")).toBe("1.25");
  await frame().getByRole("link", { name: "Go deeper" }).click();
  const middle = await chapter(host, "Deep passage");
  expect(middle.documentElement.style.getPropertyValue("zoom")).toBe("1.25");
  await vi.waitFor(() =>
    expect(Math.abs(middle.getElementById("deep")!.getBoundingClientRect().top)).toBeLessThan(40),
  );
  await expect.element(page.getByRole("combobox", { name: "Chapter" })).toHaveTextContent("Middle");

  // The side note is out of the reading order, so Next passes it.
  await button("Next chapter").click();
  await chapter(host, "The last words");
  await expect.element(button("Next chapter")).toBeDisabled();
  expect(document.activeElement).toBe(host.querySelector('[role="region"]'));

  await page.getByRole("combobox", { name: "Chapter" }).click();
  await page.getByRole("option", { name: "Chapter 3" }).click();
  await chapter(host, "A side note");
  await expect
    .element(page.getByRole("combobox", { name: "Chapter" }))
    .toHaveTextContent("A side note");
});

it("keeps a hostile book from running scripts, using the network or leaving its frame", async () => {
  const evil = "https://evil.test";
  const { host } = open(
    "hostile.epub",
    bookFile([
      {
        Title: "Trap",
        Head: `<base href="${evil}/"/><meta http-equiv="refresh" content="0;url=${evil}/refresh"/><link rel="stylesheet" href="${evil}/sheet.css"/><script src="${evil}/head.js"></script><style>@import url("${evil}/import.css"); @font-face { font-family: Spy; src: url(${evil}/font.woff2) } body { background: url(${evil}/rule.png); font-family: Spy }</style>`,
        Body: `<h1 onclick="parent.document.title = 'ran'" onmouseover="parent.document.title = 'ran'">Trap</h1>
<script>parent.document.title = "ran"; top.location = "${evil}/script"</script>
<p style="background: url(${evil}/inline.png)">Styled</p>
<img src="${evil}/image.png" srcset="${evil}/set.png 2x" onerror="parent.document.title = 'ran'" alt="picture"/>
<video src="${evil}/film.mp4" poster="${evil}/poster.png" autoplay="autoplay"></video>
<audio src="${evil}/sound.mp3" autoplay="autoplay"></audio>
<iframe src="${evil}/frame"></iframe><object data="${evil}/object.png" type="image/png">object</object><embed src="${evil}/embed"/>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="20" height="20" onload="parent.document.title = 'ran'"><script>parent.document.title = "ran"</script><image href="${evil}/svg.png" xlink:href="${evil}/xlink.png" width="9" height="9"/><foreignObject><iframe xmlns="http://www.w3.org/1999/xhtml" src="${evil}/foreign"></iframe></foreignObject></svg>
<form action="${evil}/form" target="_top"><input name="q" value="secret"/><button type="submit">Send</button></form>
<p><a href="javascript:parent.document.title='ran'">Script link</a> <a href="${evil}/top" target="_top" ping="${evil}/ping">Top link</a> <a href="data:text/html,ran">Data link</a></p>`,
      },
    ]),
  );
  document.title = "untouched";
  const address = location.href;
  const opened = vi.spyOn(window, "open").mockReturnValue(null);
  const inner = await chapter(host, "Trap");
  const frame = page.frameLocator(page.getByTitle(/^hostile\.epub: /));

  await frame.getByRole("heading", { name: "Trap" }).click();
  await frame.getByText("Script link").click();
  await frame.getByText("Data link").click();
  expect(frame.getByRole("button", { name: "Send" }).element()).toBeDisabled();
  expect(opened).not.toHaveBeenCalled();

  const website = inner.querySelector<HTMLElement>("a[data-epub-external]")!;
  website.click();
  expect(opened).not.toHaveBeenCalled();
  await frame.getByRole("link", { name: "Top link" }).click();
  expect(opened.mock.calls).toEqual([[`${evil}/top`, "_blank", "noopener,noreferrer"]]);

  expect(host.querySelector("iframe")!.contentDocument).toBe(inner);
  expect(inner.URL).toBe("about:srcdoc");
  expect(document.title).toBe("untouched");
  expect(location.href).toBe(address);
  const loaded = inner.defaultView!.performance.getEntriesByType("resource");
  expect(loaded.filter((entry) => entry.name.includes("evil.test"))).toEqual([]);
  website.removeAttribute("data-epub-external");
  expect(inner.documentElement.outerHTML).not.toContain("evil.test");
});

it("fits a fixed-layout page to the panel, and turns a right-to-left book the other way", async () => {
  const { host } = open(
    "comic.epub",
    bookFile(
      [
        {
          Title: "פרק ראשון",
          Head: '<meta name="viewport" content="width=1200, height=800"/>',
          Body: "<p>First plate</p>",
        },
        { Title: "פרק שני", Body: "<p>Second plate</p>" },
      ],
      { RightToLeft: true, Fixed: true },
    ),
  );
  await chapter(host, "First plate");
  const frame = host.querySelector("iframe")!;
  const area = host.querySelector('[role="region"]')!;
  await vi.waitFor(() => {
    const box = frame.getBoundingClientRect();
    expect(box.width).toBeGreaterThan(300);
    expect(box.width).toBeLessThanOrEqual(area.getBoundingClientRect().width);
    expect(box.width / box.height).toBeCloseTo(1.5, 2);
  });
  const left = (name: string) => button(name).element().getBoundingClientRect().left;
  expect(left("Next chapter")).toBeLessThan(left("Previous chapter"));
  await page.getByRole("combobox", { name: "Chapter" }).click();
  await expect
    .element(page.getByRole("option", { name: "פרק שני" }).getByText("פרק שני"))
    .toHaveAttribute("dir", "rtl");
});

it("reads a narrated chapter aloud, marking each passage, and starts over once it ends", async () => {
  const { host } = open(
    "story.epub",
    bookFile([
      {
        Title: "One",
        Body: '<p id="a">First passage</p><p id="b">Second passage</p>',
        Narration: {
          Audio: silentWav(2),
          Clips: [
            { Id: "a", Begin: 0, End: 0.6 },
            { Id: "b", Begin: 0.6, End: 1.2 },
          ],
        },
      },
    ]),
  );
  const inner = await chapter(host, "First passage");
  const marked = () => [...inner.querySelectorAll(".t3-epub-narration-active")].map((el) => el.id);
  await button("Read aloud").click();
  await vi.waitFor(() => expect(marked()).toEqual(["a"]), LOADING);
  await button("Pause narration").click();
  await expect.element(button("Read aloud")).toBeVisible();
  expect(marked()).toEqual(["a"]);
  await button("Read aloud").click();
  await vi.waitFor(() => expect(marked()).toEqual(["b"]), LOADING);
  await vi.waitFor(() => expect(marked()).toEqual([]), LOADING);
  await expect.element(button("Read aloud")).toBeVisible();
});

it("asks for a locked book's password", async () => {
  const locked = await fetch(
    new URL("../../web/test/fixtures/file-passwords/locked.epub", import.meta.url),
  );
  const { host } = open("locked.epub", new Uint8Array(await locked.arrayBuffer()));
  await page.getByLabelText("File password").fill("open me");
  await button("Unlock").click();
  await vi.waitFor(() => expect(host.querySelector("iframe")).not.toBeNull(), LOADING);
});
