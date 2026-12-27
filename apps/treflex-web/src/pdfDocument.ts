import {
  downloadError,
  downloadWithRetry,
  filePreviewResponseSize,
} from "@t3tools/client-runtime/file-preview";
import { getDocument, GlobalWorkerOptions, PDFWorker } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import fallbackUrl from "pdfjs-dist/wasm/openjpeg_nowasm_fallback.js?url";

// Follows apps/web/src/components/files/pdfDocument.ts and readBoundedDocument.ts.

GlobalWorkerOptions.workerSrc = workerUrl;

const ASSETS: Record<string, string> = {
  ...import.meta.glob<string>("../node_modules/pdfjs-dist/standard_fonts/*", {
    query: "?url",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob<string>("../node_modules/pdfjs-dist/cmaps/*.bcmap", {
    query: "?url",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob<string>("../node_modules/pdfjs-dist/wasm/*.{wasm,js}", {
    query: "?url",
    import: "default",
    eager: true,
  }),
};

const DIRECTORIES: Record<string, string> = { cMapUrl: "cmaps", wasmUrl: "wasm" };

class BinaryDataFactory {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    const directory = DIRECTORIES[kind] ?? "standard_fonts";
    const url = ASSETS[`../node_modules/pdfjs-dist/${directory}/${filename}`];
    if (url === undefined) throw new Error(`Unsupported PDF ${directory} asset.`);
    const response = await fetch(url);
    if (!response.ok || response.headers.get("content-type")?.startsWith("text/html"))
      throw new Error(`PDF ${directory} asset unavailable.`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

let worker: PDFWorker | undefined;

export function openPdf(bytes: ArrayBuffer) {
  worker ??= new PDFWorker();
  return getDocument({
    worker,
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    useWorkerFetch: false,
    BinaryDataFactory,
    // pdf.js imports its JavaScript decoders from here itself, past BinaryDataFactory.
    wasmUrl: new URL(".", new URL(fallbackUrl, window.location.href)).href,
    canvasMaxAreaInBytes: 32 * 1024 * 1024,
    useWasm: true,
  });
}

/** `TooLarge` holds the file's size, 0 when the server didn't say. */
export type IPdfDownload = { Bytes: ArrayBuffer } | { TooLarge: number };

/** The whole file, tried once more after a drop, unless it's over `limit` bytes. */
export function downloadPdf(
  src: string,
  signal: AbortSignal,
  limit: number,
  cache: RequestCache,
): Promise<IPdfDownload> {
  return downloadWithRetry(
    (_, isRetry) => downloadOnce(src, signal, limit, isRetry ? "reload" : cache),
    { signal },
  );
}

const unavailable = () => new Error("This file is unavailable.");

async function downloadOnce(
  src: string,
  signal: AbortSignal,
  limit: number,
  cache: RequestCache,
): Promise<IPdfDownload> {
  const response = await fetch(src, { signal, cache }).catch(() => {
    signal.throwIfAborted();
    throw unavailable();
  });
  // Left unread, a body holds its connection open until it's collected.
  const discard = () => void response.body?.cancel().catch(() => undefined);
  const size = filePreviewResponseSize(response) ?? 0;
  if (response.status === 413 || size > limit) {
    discard();
    return { TooLarge: size };
  }
  if (!response.ok || response.body === null) {
    discard();
    throw downloadError(response, unavailable());
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let read = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.length;
      if (read > limit) return { TooLarge: 0 };
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return { Bytes: await new Blob(chunks).arrayBuffer() };
}
