import { render } from "@solidjs/web";
import { createSignal, flush, Loading } from "solid-js";
import { implementation, settled } from "treflex";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import PdfFile from "./PdfFile";
import PdfViewer from "./PdfViewer";
import { featureTree } from "./testing/featureTree";

// Follows apps/web/src/components/files/PdfViewer.browser.test.tsx.

// The dev server adds a source map several times the worker's size, which dominates a test run.
vi.mock(import("pdfjs-dist/build/pdf.worker.min.mjs?url"), async () => {
  const { default: source } = await import("pdfjs-dist/build/pdf.worker.min.mjs?raw");
  return { default: URL.createObjectURL(new Blob([source], { type: "text/javascript" })) };
});

const LOADING = { timeout: 15_000 };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

interface ITestPage {
  Box: string;
  Rotate: number;
  Text: string;
  Annotations?: string;
}

const letter = (text: string, annotations = ""): ITestPage => ({
  Box: "0 0 612 792",
  Rotate: 0,
  Text: `BT /F1 24 Tf 30 700 Td (${text}) Tj ET`,
  Annotations: annotations,
});

/** Page 1 draws its title in two fonts, so pdf.js splits it in two; page 2 is turned sideways. */
const MIXED: ITestPage[] = [
  {
    Box: "0 0 612 140",
    Rotate: 0,
    Text: "BT /F1 24 Tf 30 70 Td (Quarter) Tj /F2 24 Tf (ly outlook) Tj ET",
  },
  { ...letter("Budget and risks"), Rotate: 90 },
];

function testPdf(pages: ITestPage[]) {
  const fonts = 3 + pages.length * 2;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, at) => `${3 + at * 2} 0 R`).join(" ")}] >>`,
    ...pages.flatMap(({ Box, Rotate, Text, Annotations = "" }, at) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [${Box}] /Rotate ${Rotate} /Annots [${Annotations}] /Resources << /Font << /F1 ${fonts} 0 R /F2 ${fonts + 1} 0 R >> >> /Contents ${4 + at * 2} 0 R >>`,
      `<< /Length ${Text.length} >>\nstream\n${Text}\nendstream`,
    ]),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  let source = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [at, object] of objects.entries()) {
    offsets.push(source.length);
    source += `${at + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = source.length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([source], { type: "application/pdf" });
}

function urlOf(pages: ITestPage[]) {
  const url = URL.createObjectURL(testPdf(pages));
  cleanups.push(() => URL.revokeObjectURL(url));
  return url;
}

let mounts = 0;

function mount(
  src: string,
  options: { local?: boolean; positionKey?: string; revision?: string; onRenew?: () => void } = {},
) {
  const host = document.createElement("div");
  host.style.cssText = "display:flex;width:500px;height:600px";
  document.body.append(host);
  const [reconnects, setReconnects] = createSignal(0);
  const { Features } = featureTree();
  const positionKey = options.positionKey ?? `pdf-${++mounts}`;
  const dispose = render(
    () => (
      <Features>
        <PdfViewer
          src={src}
          revision={options.revision ?? "1"}
          title="Planning PDF"
          local={options.local ?? false}
          reconnects={reconnects()}
          positionKey={positionKey}
          onRenew={async () => options.onRenew?.()}
        />
      </Features>
    ),
    host,
  );
  cleanups.push(dispose);
  flush();
  const region = host.querySelector<HTMLElement>('[role="region"]')!;
  return {
    host,
    region,
    dispose,
    setReconnects,
    canvas: (number = 1) =>
      region.querySelector<HTMLCanvasElement>(`canvas[aria-label="Page ${number}"]`)!,
    fitted: (number = 1) =>
      vi.waitFor(() => {
        const canvas = region.querySelector(`canvas[aria-label="Page ${number}"]`);
        expect(canvas?.getBoundingClientRect().width).toBe(region.clientWidth - 32);
      }, LOADING),
  };
}

const label = (text: string) => expect.element(page.getByText(text, { exact: true }), LOADING);
const find = () => page.getByRole("searchbox", { name: "Find in PDF" });
const button = (name: string) => page.getByRole("button", { name, exact: true });

it("fits the width, then finds split and rotated text and jumps to its page", async () => {
  const { region, fitted } = mount(urlOf(MIXED));
  await label("1 / 2 pages").toBeVisible();
  await fitted();
  expect(region.scrollWidth).toBe(region.clientWidth);

  region.focus();
  await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
  await expect.element(find()).toHaveFocus();
  await find().fill("quarterly outlook");
  await expect.element(page.getByRole("status")).toHaveTextContent("1/1");
  await vi.waitFor(() =>
    expect(
      Array.from(region.querySelectorAll(".pdf-find-match"), (span) => span.textContent),
    ).toEqual(["Quarter", "ly outlook"]),
  );

  await find().fill("budget");
  await label("2 / 2 pages").toBeVisible();
  const rotated = await vi.waitFor(() => {
    const span = Array.from(region.querySelectorAll("[data-pdf-text-layer] span")).find(
      (node) => node.textContent === "Budget and risks",
    );
    expect(span).toBeDefined();
    return span!;
  });
  const text = rotated.getBoundingClientRect();
  const sheet = rotated.closest("[data-pdf-text-layer]")!.getBoundingClientRect();
  expect(text.height).toBeGreaterThan(text.width);
  expect(text.left).toBeGreaterThanOrEqual(sheet.left - 1);
  expect(text.top).toBeGreaterThanOrEqual(sheet.top - 1);
  expect(text.right).toBeLessThanOrEqual(sheet.right + 1);
  expect(text.bottom).toBeLessThanOrEqual(sheet.bottom + 1);

  await userEvent.keyboard("{Escape}");
  await expect.element(find()).not.toBeInTheDocument();
  await vi.waitFor(() => expect(region.querySelector(".pdf-find-match")).toBeNull());
  expect(document.activeElement).toBe(region);
});

it("steps through matching pages both ways with Enter", async () => {
  const { region } = mount(urlOf([1, 2, 3].map((number) => letter(`Budget page ${number}`))));
  await label("1 / 3 pages").toBeVisible();
  region.focus();
  await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
  await find().fill("budget");
  const status = page.getByRole("status");
  await expect.element(status).toHaveTextContent("1/3");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  await expect.element(status).toHaveTextContent("3/3");
  await label("3 / 3 pages").toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(status).toHaveTextContent("1/3");
});

it("offers to load a large remote PDF, but not one on this machine", async () => {
  const url = "https://files.example.test/planning.pdf";
  const original = globalThis.fetch;
  const asked = vi.fn(
    async () =>
      new Response(testPdf(MIXED), { headers: { "content-length": String(51 * 1024 * 1024) } }),
  );
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    input === url ? asked() : original(input, init),
  );
  const remote = mount(url);
  await label("This file is too large to preview.").toBeVisible();
  await label("51.0 MB").toBeVisible();
  expect(page.getByRole("button", { name: "Next page" }).query()).toBeNull();
  await button("Load anyway").click();
  await label("1 / 2 pages").toBeVisible();
  remote.dispose();
  remote.host.remove();

  mount(url, { local: true });
  await label("1 / 2 pages").toBeVisible();
  expect(asked).toHaveBeenCalledTimes(3);
});

it("loads a PDF that failed again by itself once the server is back, at a new address", async () => {
  const original = globalThis.fetch;
  const url = "https://files.example.test/missing.pdf";
  let missing = true;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input !== url) return original(input, init);
    return missing ? new Response(null, { status: 404 }) : new Response(testPdf(MIXED));
  });
  const onRenew = vi.fn<() => void>();
  const { setReconnects } = mount(url, { onRenew });
  await label("This file is unavailable.").toBeVisible();
  await expect.element(button("Try again")).toBeVisible();
  missing = false;
  setReconnects(1);
  await label("1 / 2 pages").toBeVisible();
  expect(onRenew).toHaveBeenCalledTimes(1);

  setReconnects(2);
  flush();
  await label("1 / 2 pages").toBeVisible();
  expect(onRenew).toHaveBeenCalledTimes(1);
});

it("says what's wrong with a file that isn't a PDF", async () => {
  const url = URL.createObjectURL(new Blob(["not a pdf"]));
  cleanups.push(() => URL.revokeObjectURL(url));
  const { region } = mount(url);
  await vi.waitFor(
    () => expect(region.textContent).toBe("Invalid PDF structure.Try again"),
    LOADING,
  );
});

it.each(["ctrl wheel", "Safari gesture"])(
  "zooms on a pinch sent as a %s, keeping the point under it still",
  async (kind) => {
    const { region, canvas, fitted } = mount(urlOf([letter("One"), letter("Two")]));
    await label("1 / 2 pages").toBeVisible();
    await fitted();
    const start = canvas().getBoundingClientRect();
    const at = { clientX: start.left + start.width / 2, clientY: start.top + start.height * 0.6 };
    const pinch = (type: string, scale: number) => {
      const event =
        kind === "ctrl wheel"
          ? new WheelEvent("wheel", {
              deltaY: -25,
              ctrlKey: true,
              ...at,
              bubbles: true,
              cancelable: true,
            })
          : Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, ...at });
      canvas().dispatchEvent(event);
      return event;
    };
    if (kind === "Safari gesture") pinch("gesturestart", 1);
    for (let step = 1; step <= 3; step++) {
      const { width } = canvas().getBoundingClientRect();
      expect(pinch("gesturechange", 1.25 ** step).defaultPrevented).toBe(true);
      await vi.waitFor(() => expect(canvas().getBoundingClientRect().width).toBeGreaterThan(width));
    }
    const { top, height } = canvas().getBoundingClientRect();
    expect(Math.abs(top + 0.6 * height - at.clientY)).toBeLessThan(3);
    await expect.element(button("Fit width")).not.toHaveTextContent("Fit width");
    await button("Fit width").click();
    await vi.waitFor(() =>
      expect(canvas().getBoundingClientRect().width).toBe(region.clientWidth - 32),
    );
  },
);

it("keeps the place when the panel is resized, and when the file is opened again", async () => {
  const pages = [1, 2, 3, 4].map((number) => letter(`Page ${number}`));
  const positionKey = "kept-place";
  const first = mount(urlOf(pages), { positionKey });
  await label("1 / 4 pages").toBeVisible();
  await first.fitted();
  const fraction = (region: HTMLElement, canvas: HTMLCanvasElement) => {
    const sheet = canvas.getBoundingClientRect();
    return (region.getBoundingClientRect().top - sheet.top) / sheet.height;
  };
  await button("Next page").click();
  await button("Next page").click();
  await label("3 / 4 pages").toBeVisible();
  first.region.scrollBy({ top: 200 });
  await vi.waitFor(() => expect(fraction(first.region, first.canvas(3))).toBeGreaterThan(0.2));
  const read = fraction(first.region, first.canvas(3));

  first.host.style.width = "380px";
  await first.fitted(3);
  await vi.waitFor(() =>
    expect(Math.abs(fraction(first.region, first.canvas(3)) - read)).toBeLessThan(0.02),
  );
  await label("3 / 4 pages").toBeVisible();
  first.dispose();
  first.host.remove();

  const again = mount(urlOf(pages), { positionKey, revision: "2" });
  await label("3 / 4 pages").toBeVisible();
  await vi.waitFor(() =>
    expect(Math.abs(fraction(again.region, again.canvas(3)) - read)).toBeLessThan(0.02),
  );
});

/** The whole preview, whose signed address and file revision the test sets. */
function mountFile(native: boolean) {
  vi.spyOn(navigator, "pdfViewerEnabled", "get").mockReturnValue(native);
  cleanups.push(() => vi.restoreAllMocks());
  const pages = [letter("One"), letter("Two"), letter("Three")];
  const address = "https://files.example.test/report.pdf";
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith(address) ? new Response(testPdf(pages)) : original(input, init),
  );
  const signed = { Url: `${address}?grant=1`, FileRevision: "a" };
  const { Features } = featureTree(
    {},
    {
      implementations: [
        implementation(assetUrlEffect, () => ({
          ...signed,
          ExpiresAt: Number.MAX_SAFE_INTEGER,
        })),
      ],
    },
  );
  const host = document.createElement("div");
  host.style.cssText = "display:flex;width:500px;height:600px";
  document.body.append(host);
  const [revision, setRevision] = createSignal(0);
  cleanups.push(
    render(
      () => (
        <Features>
          <Loading>
            <PdfFile
              resource={{ _tag: "attachment", attachmentId: "a-1" } as never}
              title="Report PDF"
              revision={revision()}
              positionKey={`file-${++mounts}`}
            />
          </Loading>
        </Features>
      ),
      host,
    ),
  );
  flush();
  const change = async (next: Partial<typeof signed>) => {
    Object.assign(signed, next);
    setRevision((held) => held + 1);
    flush();
    await settled();
    flush();
  };
  return { host, change, another: (grant: number) => `${address}?grant=${grant}` };
}

it("leaves an unchanged PDF open when its address is renewed, and reloads a changed one at the same page", async () => {
  const { host, change, another } = mountFile(false);
  await label("1 / 3 pages").toBeVisible();
  await button("Next page").click();
  await label("2 / 3 pages").toBeVisible();
  const region = host.querySelector('[role="region"]');

  await change({ Url: another(2) });
  expect(host.querySelector('[role="region"]')).toBe(region);
  await label("2 / 3 pages").toBeVisible();

  await change({ Url: another(3), FileRevision: "b" });
  expect(host.querySelector('[role="region"]')).not.toBe(region);
  await label("2 / 3 pages").toBeVisible();
});

it("opens a PDF on this machine in the browser's own viewer", async () => {
  const { host } = mountFile(true);
  await vi.waitFor(() =>
    expect(host.querySelector("iframe")?.src).toMatch(/#navpanes=0&view=FitH$/),
  );
  expect(host.querySelector('[role="region"]')).toBeNull();
});

it("follows a link to a page, and offers only web addresses outside the file", async () => {
  const link = (target: string) =>
    `<< /Type /Annot /Subtype /Link /Rect [30 600 200 640] ${target} >>`;
  const { region } = mount(
    urlOf([
      letter(
        "Contents",
        [
          link("/Dest [7 0 R /Fit]"),
          link("/A << /S /URI /URI (https://example.test/) >>"),
          link("/A << /S /URI /URI (javascript:alert\\(1\\)) >>"),
        ].join(" "),
      ),
      letter("Second"),
      letter("Third"),
    ]),
  );
  await label("1 / 3 pages").toBeVisible();
  const links = await vi.waitFor(() => {
    const found = Array.from(region.querySelectorAll("a"));
    expect(found.length).toBeGreaterThan(0);
    return found;
  }, LOADING);
  expect(links.map((node) => node.getAttribute("href"))).toEqual([
    "#page=3",
    "https://example.test/",
  ]);
  links[0]!.click();
  await label("3 / 3 pages").toBeVisible();
});
