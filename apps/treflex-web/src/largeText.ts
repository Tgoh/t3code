import { filePreviewDelimiter, parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import { createLegacyTextEncodingDetector } from "@t3tools/shared/filePreview";

// Follows largeTextProtocol.ts, fullFileText.ts, estimatedLines in LargeFilePreview.tsx and
// firstScreen in LargeTextViewer.tsx, all in apps/web/src/components/files.

export const LARGE_TEXT_MAX_BYTES = 256 * 1024 * 1024;
export const LARGE_TEXT_MAX_ROWS = 5_000_000;
export const LARGE_TEXT_MAX_COLUMNS = 1024;
export const PREVIEW_PAGE_ROWS = 32;
// Browsers stop laying out an element near 33.5 million px.
const RENDERED_MAX_LINES = 1_200_000;
/** Past this the main thread can't hold the text, so only the worker's viewer shows it. */
export const FULL_TEXT_MAX_BYTES = 64 * 1024 * 1024;

export type IDelimiter = "," | "\t";

export type ILargeTextFailure =
  | "document-too-large"
  | "document-unavailable"
  | "read-failed"
  | "text-binary"
  | "text-not-utf8"
  | "text-line-too-long"
  | "text-too-many-rows"
  | "text-download-incomplete"
  | "text-copy-before-loaded";

export const LARGE_TEXT_FAILURES: Record<ILargeTextFailure, string> = {
  "document-too-large": "This file is too large to preview.",
  "document-unavailable": "This file is unavailable.",
  "read-failed": "Could not read this file.",
  "text-binary": "This file contains binary data.",
  "text-not-utf8": "This file is not UTF-8 text. Open it in another app to view its contents.",
  "text-line-too-long": "A line or record exceeds the 1 MB preview limit.",
  "text-too-many-rows": "Text previews support up to 5 million rows.",
  "text-download-incomplete": "The file download was incomplete. Close it and try again.",
  "text-copy-before-loaded": "Wait for the file to finish loading before copying.",
};

export type ILargeTextRequest =
  | {
      Type: "open";
      Src: string;
      SizeBytes: number;
      AllowLarge: boolean;
      Delimiter: IDelimiter | null;
    }
  | { Type: "page"; Index: number }
  | { Type: "copy" };

export type ILargeTextResult =
  | { Type: "ready"; Count: number; Columns: number; SizeBytes: number }
  | { Type: "page"; Index: number; Rows: string[][] }
  | { Type: "copy"; Text: string }
  | { Type: "error"; During: ILargeTextRequest["Type"]; Code: ILargeTextFailure };

export const fileDelimiter = (name: string, mimeType?: string): IDelimiter | null =>
  filePreviewDelimiter(mimeType === undefined ? { name } : { name, mimeType });

/** Text as the viewer's rows. An incomplete text's last row is left out, as it may be cut short. */
export function textRows(
  text: string,
  delimiter: IDelimiter | null,
  complete: boolean,
): readonly (readonly string[])[] {
  if (text === "") return [];
  const rows: readonly (readonly string[])[] =
    delimiter === null
      ? text
          .replace(/\r?\n$|\r$/, "")
          .split(/\r\n|\n|\r/)
          .map((line) => [line])
      : parseDelimitedPreview(text, delimiter, {
          maxRows: LARGE_TEXT_MAX_ROWS,
          maxColumns: LARGE_TEXT_MAX_COLUMNS + 1,
          maxCellLength: Number.MAX_SAFE_INTEGER,
          inputComplete: complete,
        }).rows;
  return complete ? rows : rows.slice(0, -1);
}

export function countLineBreaks(text: string, afterCr = false): number {
  let lines = 0;
  if (!text.includes("\r")) {
    for (let i = afterCr ? 1 : 0; (i = text.indexOf("\n", i)) !== -1; i++) lines++;
    return lines;
  }
  const breaks = /\r\n?|\n/g;
  if (afterCr && text.startsWith("\n")) breaks.lastIndex = 1;
  while (breaks.test(text)) lines++;
  return lines;
}

/** The whole file's lines, judged from its first part, so highlighting is decided once. */
export function estimatedLines(preview: string, sizeBytes: number): number {
  const lines = 1 + countLineBreaks(preview);
  return (lines / Math.max(1, new TextEncoder().encode(preview).length)) * sizeBytes;
}

function decodeLegacy(chunks: readonly Uint8Array[]): string | null {
  const strict = (encoding: string) => {
    const decoder = new TextDecoder(encoding, { fatal: true });
    try {
      const text = chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join("");
      return text + decoder.decode();
    } catch {
      return null;
    }
  };
  if (strict("utf-8") !== null) return null;
  const detector = createLegacyTextEncodingDetector();
  for (const chunk of chunks) detector.push(chunk);
  return strict(detector.encoding());
}

const SWAP_INTERVAL_MS = 1_000;

/**
 * A file's whole text, or null when the main thread can't hold or lay it out. `onProgress` gets the
 * whole lines so far, at most once a second.
 */
export async function readFullText(
  body: ReadableStream<Uint8Array>,
  onProgress: (text: string) => void,
  now: () => number = () => performance.now(),
): Promise<string | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let text = "";
  let lines = 1;
  let swapped = now();
  const add = (part: string) => {
    lines += countLineBreaks(part, text.endsWith("\r"));
    text += part;
    return lines <= RENDERED_MAX_LINES && text.length <= FULL_TEXT_MAX_BYTES;
  };
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(next.value);
      if (!add(decoder.decode(next.value, { stream: true }))) return null;
      if (now() - swapped < SWAP_INTERVAL_MS) continue;
      swapped = now();
      onProgress(text.slice(0, Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r")) + 1));
    }
    if (!add(decoder.decode())) return null;
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return (text.includes("\uFFFD") ? decodeLegacy(chunks) : null) ?? text;
}
