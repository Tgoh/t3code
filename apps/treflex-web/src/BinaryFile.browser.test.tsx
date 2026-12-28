import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { implementation } from "treflex";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import sqlSource from "../../web/node_modules/sql.js/dist/sql-wasm.js?raw";
import sqlWasmUrl from "../../web/node_modules/sql.js/dist/sql-wasm.wasm?url";
import "./index.css";
import type { IFilePanel } from "./FilePanel";
import { AttachmentPreview } from "./FilePreviewPanel";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { startDiffWorkers } from "./testing/diffWorkers";
import { featureTree } from "./testing/featureTree";
import { zip } from "./testing/officeFiles";

startDiffWorkers("light");

const machine = vi.hoisted(() => ({ local: true }));
vi.mock("@t3tools/shared/hostClassification", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isLocalLoopbackHost: () => machine.local,
}));

const LOADING = { timeout: 8_000 };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  machine.local = true;
});

const ADDRESS = "https://files.example.test/";

/** Opens an attachment that downloads as `body`, or that is really served at `url`. */
function open(name: string, body: Uint8Array<ArrayBuffer> | null, url = `${ADDRESS}${name}`) {
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith(ADDRESS) ? new Response(body) : original(input, init),
  );
  const { Features } = featureTree(
    {},
    {
      implementations: [
        implementation(assetUrlEffect, () => ({
          Url: url,
          ExpiresAt: Number.MAX_SAFE_INTEGER,
        })),
      ],
    },
  );
  const panel = {
    Source: { Kind: "attachment", Id: name, Name: name, MimeType: "", SizeBytes: 0 },
    Read: null,
  } as unknown as IFilePanel;
  const host = document.createElement("div");
  host.style.cssText = "display:flex;flex-direction:column;width:600px;height:400px";
  document.body.append(host);
  const dispose = render(
    () => (
      <Features>
        <AttachmentPreview panel={panel} />
      </Features>
    ),
    host,
  );
  cleanups.push(dispose);
  flush();
  return host;
}

const shows = (text: string) => expect.element(page.getByText(text), LOADING).toBeVisible();
const button = (name: string) => page.getByRole("button", { name, exact: true });
const names = (host: HTMLElement) =>
  [...host.querySelectorAll("tbody button")].map((row) => row.textContent);

/** `megabytes` of mostly zeros, with `noise` random bytes in each megabyte. */
function filler(megabytes: number, noise = 0) {
  const bytes = new Uint8Array(megabytes * 1024 * 1024);
  for (let at = 0; noise > 0 && at < bytes.length; at += 1024 * 1024)
    crypto.getRandomValues(bytes.subarray(at, at + noise));
  return bytes;
}
async function compressed(bytes: Uint8Array<ArrayBuffer>, format: "gzip" | "deflate-raw") {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

it("walks an archive's folders, opens its files as source, and comes back to the same place", async () => {
  const many = Object.fromEntries(
    Array.from({ length: 40 }, (_, at) => [`docs/part-${String(at).padStart(2, "0")}.txt`, "x"]),
  );
  const host = open(
    "bundle.zip",
    zip({ ...many, "docs/web.html": "<script>parent.ran = true</script>", "readme.txt": "hello" }),
  );
  await shows("Archive contents");
  expect(names(host)).toEqual(["docs", "readme.txt"]);
  expect(host.textContent).toContain("42 entries · ");
  await expect.element(button("Parent folder")).toBeDisabled();

  await button("docs").click();
  await shows("docs/");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Parent folder");
  const list = () => host.querySelector("table")!.parentElement!;
  list().scrollTop = 200;
  await button("web.html").click();
  await vi.waitFor(
    () =>
      expect(host.querySelector("diffs-container")?.shadowRoot?.textContent).toContain(
        "<script>parent.ran = true</script>",
      ),
    LOADING,
  );
  expect(host.querySelector("iframe")).toBeNull();
  expect((window as { ran?: boolean }).ran).toBeUndefined();

  await button("Back to archive").click();
  expect(list().scrollTop).toBeGreaterThanOrEqual(200);

  await button("Parent folder").click();
  expect(names(host)).toEqual(["docs", "readme.txt"]);
  expect(document.activeElement).toBe(list());
});

it("shows an image from an archive, and nothing that is neither text nor an image", async () => {
  const canvas = new OffscreenCanvas(3, 2);
  canvas.getContext("2d")!.fillRect(0, 0, 3, 2);
  const png = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
  const host = open(
    "bundle.zip",
    zip({ "a.png": png, "inner.zip": zip({ "deep.txt": "deep" }), "b.bin": Uint8Array.of(0, 1) }),
  );
  await button("a.png").click();
  await shows("3 × 2");
  const source = host.querySelector("img")!.src;
  expect(source).toMatch(/^blob:/);
  await button("Back to archive").click();
  await expect(fetch(source)).rejects.toThrow();

  for (const name of ["inner.zip", "b.bin"]) {
    await button(name).click();
    await shows("Only UTF-8 text and images can be opened inside an archive.");
    expect(host.textContent).not.toContain("deep.txt");
    await button("Back to archive").click();
  }
});

const EXPANDED = "The expanded archive exceeds the preview size or compression ratio limit.";

it("refuses an archive with too many entries, too much data or an overlong path", async () => {
  // This machine's own files have no download limit, and these limits hold all the same.
  const zeros = await compressed(filler(20), "deflate-raw");
  const large = await compressed(filler(26, 8192), "deflate-raw");
  const largeSize = 26 * 1024 * 1024;
  const cases: [string, Uint8Array<ArrayBuffer>, string][] = [
    [
      "many.zip",
      zip(Object.fromEntries(Array.from({ length: 2049 }, (_, at) => [`${at}.txt`, ""]))),
      "This archive contains more than 2,048 entries.",
    ],
    ["ratio.zip", zip({ "zeros.txt": { Data: zeros, Size: 20 * 1024 * 1024 } }), EXPANDED],
    [
      "total.zip",
      zip({ a: { Data: large, Size: largeSize }, b: { Data: large, Size: largeSize } }),
      EXPANDED,
    ],
    ["lying.zip", zip({ "small.txt": { Data: zeros, Size: 10 } }), "Bug : "],
    ["ratio.gz", await compressed(filler(20), "gzip"), EXPANDED],
    ["total.gz", await compressed(filler(51, 8192), "gzip"), EXPANDED],
    ["path.zip", zip({ ["a".repeat(1025)]: "x" }), "An archive path is too long to preview."],
  ];
  for (const [name, body, message] of cases) {
    const host = open(name, body);
    const alert = await vi.waitFor(() => {
      const found = host.querySelector('[role="alert"]');
      expect(found, name).not.toBeNull();
      return found!;
    }, LOADING);
    expect(alert.textContent).toContain(message);
    expect(host.querySelector("table"), name).toBeNull();
    cleanups.pop()!();
    host.remove();
  }
});

it("lists an entry over 10 MB without opening it, and keeps climbing paths inside the list", async () => {
  const host = open(
    "bundle.zip",
    zip({ "big.txt": "a".repeat(10 * 1024 * 1024 + 1), "../../climb.txt": "x" }),
  );
  await shows("Archive contents");
  expect(names(host).join()).not.toContain("..");
  await button("big.txt").click();
  await shows("Entry previews are limited to 10 MB.");
  await button("Back to archive").click();
  await shows("Archive contents");
});

it("asks for a locked archive's password", async () => {
  const locked = await fetch(
    new URL("../../web/test/fixtures/file-passwords/locked.epub", import.meta.url),
  );
  const host = open("locked.zip", new Uint8Array(await locked.arrayBuffer()));
  await page.getByLabelText("File password").fill("wrong");
  await button("Unlock").click();
  await shows("Incorrect password. Try again.");
  await page.getByLabelText("File password").fill("open me");
  await button("Unlock").click();
  await shows("Archive contents");
  expect(names(host).length).toBeGreaterThan(0);
});

it("lists a Mac disk image, links included, and reads a file from it", async () => {
  // The worker reads the image itself, where the stand-in fetch doesn't reach.
  const image = await fetch(
    new URL("../../web/test/fixtures/disk-images/demo.dmg", import.meta.url),
  );
  const url = URL.createObjectURL(await image.blob());
  cleanups.push(() => URL.revokeObjectURL(url));
  const host = open("demo.dmg", null, url);
  await shows("Demo 1.0");
  expect(names(host)).toContain("Demo.app");
  await shows("→ /Applications");
  await button("Demo.app").click();
  await button("Contents").click();
  await button("Info.plist").click();
  await vi.waitFor(
    () => expect(host.querySelector("diffs-container")?.shadowRoot?.textContent).toContain("plist"),
    LOADING,
  );
});

interface ISqlDatabase {
  run(sql: string): void;
  export(): Uint8Array<ArrayBuffer>;
  close(): void;
}

async function database(sql: string) {
  const script = document.createElement("script");
  script.textContent = sqlSource;
  document.head.append(script);
  script.remove();
  const { initSqlJs } = window as unknown as {
    initSqlJs: (options: {
      locateFile: () => string;
    }) => Promise<{ Database: new () => ISqlDatabase }>;
  };
  const { Database } = await initSqlJs({ locateFile: () => sqlWasmUrl });
  const held = new Database();
  held.run(sql);
  const bytes = held.export();
  held.close();
  return bytes;
}

it("pages through a database's tables, read-only", async () => {
  const bytes = await database(`
    CREATE TABLE orders (id INTEGER, note TEXT, scan BLOB);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 120)
      INSERT INTO orders SELECT i, CASE i WHEN 1 THEN NULL ELSE 'note ' || i END, x'0102' FROM n;
    CREATE TABLE empty (only_column TEXT);
    CREATE TABLE zebra (name TEXT);
    INSERT INTO zebra VALUES (printf('%.*c', 2000, 'z'));
  `);
  const host = open("shop.sqlite", bytes);
  await shows("This table is empty.");
  expect(host.textContent).toContain("0 rows · 1 column · ");
  expect(host.textContent).toContain("Read-only.");

  const choose = async (name: string) => {
    await page.getByRole("combobox", { name: "Table" }).click();
    await page.getByRole("option", { name }).click();
  };
  const cells = () => [...host.querySelectorAll("td")].map((cell) => cell.textContent);
  await choose("orders (120 rows)");
  await shows("1–50 of 120");
  await vi.waitFor(() => expect(cells().slice(0, 3)).toEqual(["1", "NULL", "[blob: 2 bytes]"]));
  await button("Next rows").click();
  await vi.waitFor(() => expect(cells()[0]).toBe("51"));
  await button("Next rows").click();
  await shows("101–120 of 120");
  await vi.waitFor(() => expect(cells()).toHaveLength(60));
  const next = host.querySelector('[aria-label="Next rows"]')!;
  expect(next.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(next);

  await choose("zebra (1 row)");
  await vi.waitFor(() => expect(cells()).toEqual(["z".repeat(1024)]));
});

it("opens the main file of a database that keeps a -wal beside it", async () => {
  const bytes = await database("CREATE TABLE saved (name TEXT); INSERT INTO saved VALUES ('kept')");
  // The header's read and write versions, which say the database uses a write-ahead log.
  bytes.set([2, 2], 18);
  open("live.db", bytes);
  await shows("kept");
});

it("offers a file over the download limit anyway when it comes from another machine", async () => {
  machine.local = false;
  const body = zip({ "a.bin": filler(26), "b.bin": filler(26) });
  open("large.zip", body);
  await shows("This file is too large to preview.");
  await button("Load anyway").click();
  await shows("Archive contents");
});
