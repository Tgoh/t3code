import { filePreviewResponseSize } from "@t3tools/client-runtime/file-preview";
import { createCsvPreviewDetector, parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import {
  createLegacyTextEncodingDetector,
  FILE_TEXT_SAMPLE_BYTES,
  filePreviewEncoding,
  type LegacyTextEncoding,
} from "@t3tools/shared/filePreview";

import {
  type ILargeTextFailure,
  type ILargeTextRequest,
  type ILargeTextResult,
  LARGE_TEXT_MAX_BYTES,
  LARGE_TEXT_MAX_COLUMNS,
  LARGE_TEXT_MAX_ROWS,
  PREVIEW_PAGE_ROWS,
} from "./largeText";

// Follows apps/web/src/components/files/largeText.worker.ts. It answers once the whole file is
// indexed, as the viewer shows the first megabyte until then.

const FAILURE = "LargeTextFailure";

function failure(code: ILargeTextFailure): Error {
  const error = new Error(code);
  error.name = FAILURE;
  return error;
}

const chunks: { start: number; blob: Blob }[] = [];
const offsets: Float64Array[] = [new Float64Array(65536)];
let entries = 1;
let size = 0;
let downloaded = 0;
let delimiter: "," | ";" | "\t" | null = null;
let complete = false;
let columns = 1;
// Row and field boundary bytes (\n, \r, \t, ",", ";", '"') never occur inside a GB18030 or
// CP949 character (trail bytes are 0x30-0x39 or 0x40-0xFE), so each page decodes alone.
let encoding: "utf-8" | LegacyTextEncoding = "utf-8";
const MAX_RECORD_BYTES = 1024 * 1024;

const reply = (value: ILargeTextResult) => self.postMessage(value, { transfer: [] });

const at = (index: number) => offsets[index >>> 16]![index & 65535]!;

function set(index: number, value: number) {
  offsets[index >>> 16] ??= new Float64Array(65536);
  offsets[index >>> 16]![index & 65535] = value;
}

async function read(start: number, end: number): Promise<string> {
  let low = 0;
  let high = chunks.length;
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (chunks[mid]!.start <= start) low = mid;
    else high = mid;
  }
  const parts: Blob[] = [];
  for (let i = low; i < chunks.length; i++) {
    const part = chunks[i]!;
    if (part.start >= end) break;
    parts.push(part.blob.slice(Math.max(0, start - part.start), end - part.start));
  }
  const bytes = await new Blob(parts).arrayBuffer();
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: start > 0 }).decode(bytes);
  } catch {
    throw failure("text-not-utf8");
  }
}

async function page(index: number) {
  const start = index * PREVIEW_PAGE_ROWS;
  const end = Math.min(entries - 1, start + PREVIEW_PAGE_ROWS);
  if (start >= end) return;
  const text = await read(at(start), at(end));
  const rows = delimiter
    ? parseDelimitedPreview(text, delimiter, {
        maxRows: PREVIEW_PAGE_ROWS,
        maxColumns: LARGE_TEXT_MAX_COLUMNS,
        maxCellLength: MAX_RECORD_BYTES,
        detectCsv: false,
        stripBom: false,
      }).rows
    : text
        .replace(/\r?\n$|\r$/, "")
        .split(/\r\n|\n|\r/)
        .map((line) => [line]);
  reply({ Type: "page", Index: index, Rows: rows });
}

function decodeUtf16(decoder: TextDecoder, bytes?: Uint8Array<ArrayBuffer>) {
  try {
    return decoder.decode(bytes, { stream: bytes !== undefined });
  } catch {
    throw failure("text-not-utf8");
  }
}

// The index scans single-byte delimiters, so UTF-16 is transcoded first. `downloaded` keeps the
// original byte count, for the transfer limit and to tell a cut-off download.
async function* textChunks(
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
  limit: number,
) {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  while (length < FILE_TEXT_SAMPLE_BYTES) {
    const next = await reader.read();
    if (next.done) break;
    parts.push(next.value);
    length += next.value.length;
  }
  if (!parts.length) return;
  const prefix =
    parts.length === 1 ? parts[0]! : new Uint8Array(await new Blob(parts).arrayBuffer());
  const detected = filePreviewEncoding(prefix);
  if (detected === "binary") throw failure("text-binary");
  // The BOM stays: the first page and Copy each strip it when reading the index.
  const decoder =
    detected === "utf-8" ? null : new TextDecoder(detected, { fatal: true, ignoreBOM: true });
  const encoder = new TextEncoder();
  let chunk = prefix;
  while (true) {
    downloaded += chunk.length;
    if (downloaded > limit) throw failure("document-too-large");
    if (decoder) {
      const text = decodeUtf16(decoder, chunk);
      if (text) yield encoder.encode(text);
    } else if (chunk.length) yield chunk;
    const next = await reader.read();
    if (next.done) break;
    chunk = next.value;
  }
  if (decoder) decodeUtf16(decoder);
}

async function open(input: Extract<ILargeTextRequest, { Type: "open" }>) {
  delimiter = input.Delimiter;
  const limit = input.AllowLarge ? Infinity : LARGE_TEXT_MAX_BYTES;
  if (input.SizeBytes > limit) throw failure("document-too-large");
  const response = await fetch(input.Src, {
    headers: input.AllowLarge ? {} : { Range: `bytes=0-${limit}` },
    cache: "no-store",
  });
  if (!response.ok) void response.body?.cancel().catch(() => undefined);
  if (response.status === 413) throw failure("document-too-large");
  if (!response.ok || !response.body) throw failure("document-unavailable");
  const total = filePreviewResponseSize(response);
  if (total !== undefined && total > limit) {
    void response.body.cancel().catch(() => undefined);
    throw failure("document-too-large");
  }
  const reader = response.body.getReader();
  const stream = textChunks(reader, limit);
  let state = 0;
  let fieldStart = true;
  let cr = false;
  let rowColumns = 1;
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let legacy: ReturnType<typeof createLegacyTextEncodingDetector> | undefined;
  const checkEncoding = async (value?: Uint8Array) => {
    if (legacy) {
      if (value) legacy.push(value);
    } else {
      try {
        utf8.decode(value, { stream: value !== undefined });
        return;
      } catch {
        legacy = createLegacyTextEncodingDetector();
        for (const chunk of chunks) legacy.push(new Uint8Array(await chunk.blob.arrayBuffer()));
      }
    }
    encoding = legacy.encoding();
  };
  let bom = 0;
  try {
    let prefix: Uint8Array<ArrayBuffer> | undefined;
    if (delimiter === ",") {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      const detector = createCsvPreviewDetector();
      const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
      let length = 0;
      let detected: "," | ";" | undefined;
      while (length <= 1024 * 1024 && detected === undefined) {
        const next = await stream.next();
        if (next.done) {
          detected = detector.push(decoder.decode()) ?? detector.finish(true);
          break;
        }
        parts.push(next.value);
        length += next.value.length;
        detected = detector.push(decoder.decode(next.value, { stream: true }));
      }
      prefix = new Uint8Array(await new Blob(parts).arrayBuffer());
      delimiter = detected ?? detector.finish(false);
    }
    const separator = delimiter?.charCodeAt(0);
    while (true) {
      const next = prefix ? { value: prefix, done: false as const } : await stream.next();
      prefix = undefined;
      if (next.done) break;
      const value = next.value;
      chunks.push({ start: size, blob: new Blob([value]) });
      await checkEncoding(value);
      for (let i = 0; i < value.length; i++) {
        // Past the BOM, check the record limit once per run of ordinary bytes.
        if (
          !cr &&
          state < 2 &&
          size + i >= 3 &&
          (state === 1 || value[i]! > 13 || value[i] === separator)
        ) {
          const lastAllowed = at(entries - 1) + MAX_RECORD_BYTES - size;
          if (state === 1) {
            for (;;) {
              while (i < value.length && value[i] !== 34 && value[i] !== 0) i++;
              if (i + 2 >= value.length || value[i] !== 34) break;
              if (value[i + 1] === 34) i += 2;
              else if (value[i + 1] === separator && value[i + 2] === 34) {
                rowColumns++;
                i += 3;
              } else break;
            }
          } else if (separator === undefined) {
            while (i < value.length && value[i]! > 13) i++;
          } else {
            const len = value.length;
            for (;;) {
              const start = i;
              let b = 0;
              while (i < len && (b = value[i]!) > 13 && b !== separator && b !== 34) i++;
              if (i < len && b === separator) {
                rowColumns++;
                fieldStart = true;
                i++;
                continue;
              }
              if (i > start) fieldStart = false;
              break;
            }
          }
          if (i - 1 > lastAllowed) throw failure("text-line-too-long");
          if (i === value.length) break;
        }
        const byte = value[i]!;
        const pos = size + i;
        if (pos === bom && byte === [239, 187, 191][pos]) {
          bom++;
          continue;
        }
        // EF or EF BB without the rest of the UTF-8 BOM is the start of the first field's text.
        if (bom > 0 && bom < 3) {
          bom = 3;
          fieldStart = false;
        }
        if (byte === 0) throw failure("text-binary");
        if (pos - at(entries - 1) > MAX_RECORD_BYTES) throw failure("text-line-too-long");
        if (cr) {
          cr = false;
          if (byte === 10) {
            set(entries - 1, pos + 1);
            continue;
          }
        }
        if (delimiter) {
          if (state === 1) {
            if (byte === 34) state = 2;
            continue;
          }
          if (state === 2) {
            if (byte === 34) {
              state = 1;
              continue;
            }
            state = 0;
          }
          if (byte === 34 && fieldStart) {
            state = 1;
            fieldStart = false;
            continue;
          }
          if (byte === separator) {
            rowColumns++;
            fieldStart = true;
            continue;
          }
        }
        if (byte === 10 || byte === 13) {
          if (delimiter && entries === 1 && fieldStart && rowColumns === 1) {
            // Moves the table's start while keeping the original bytes for Copy.
            set(0, pos + 1);
          } else {
            if (entries > LARGE_TEXT_MAX_ROWS) throw failure("text-too-many-rows");
            set(entries++, pos + 1);
            columns = Math.max(columns, rowColumns);
          }
          rowColumns = 1;
          fieldStart = true;
          cr = byte === 13;
        } else fieldStart = false;
      }
      size += value.length;
    }
    await checkEncoding();
    if (total !== undefined && downloaded !== total) throw failure("text-download-incomplete");
    if (size > at(entries - 1)) {
      if (size - at(entries - 1) > MAX_RECORD_BYTES) throw failure("text-line-too-long");
      if (entries > LARGE_TEXT_MAX_ROWS) throw failure("text-too-many-rows");
      set(entries++, size);
      columns = Math.max(columns, rowColumns);
    }
    complete = true;
    reply({ Type: "ready", Count: entries - 1, Columns: columns, SizeBytes: downloaded });
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

async function copy() {
  if (!complete) throw failure("text-copy-before-loaded");
  reply({ Type: "copy", Text: await read(0, size) });
}

self.addEventListener("message", (event: MessageEvent<ILargeTextRequest>) => {
  const input = event.data;
  const work =
    input.Type === "open" ? open(input) : input.Type === "page" ? page(input.Index) : copy();
  work.catch((cause: unknown) =>
    reply({
      Type: "error",
      During: input.Type,
      Code:
        cause instanceof Error && cause.name === FAILURE
          ? (cause.message as ILargeTextFailure)
          : "read-failed",
    }),
  );
});
