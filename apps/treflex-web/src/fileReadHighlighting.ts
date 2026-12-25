import type { DiffsStreamTokenizer, ThemedToken } from "@pierre/diffs";

// Follows useFileReadHighlighting in apps/web/src/components/chat/useFileReadHighlighting.ts.

export const FILE_READ_CHUNK_SIZE = 24;

export const CHUNK_END_ATTRIBUTE = "data-file-read-chunk-end";

export type HighlightedChunk = ReadonlyArray<ReadonlyArray<ThemedToken> | undefined>;

/**
 * Highlights the excerpt under `root` a chunk a frame, as far as the chunks that have scrolled
 * into view, and hands every chunk done so far to `onChunks`. Returns the stop.
 */
export function highlightFileRead(options: {
  root: HTMLElement;
  lines: ReadonlyArray<string>;
  tokenizer: Promise<DiffsStreamTokenizer | null>;
  onChunks: (chunks: ReadonlyArray<HighlightedChunk>) => void;
}): () => void {
  const { root, lines: source } = options;
  const chunks: HighlightedChunk[] = [];
  let lineCount = 0;
  let requestedLineCount = Math.min(FILE_READ_CHUNK_SIZE, source.length);
  let frame: number | undefined;
  let tokenizer: DiffsStreamTokenizer | undefined;
  let stopped = false;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const end = Number(entry.target.getAttribute(CHUNK_END_ATTRIBUTE));
        requestedLineCount = Math.max(requestedLineCount, end);
        observer.unobserve(entry.target);
      }
      schedule();
    },
    { root },
  );

  function stop() {
    if (stopped) return;
    stopped = true;
    if (frame !== undefined) cancelAnimationFrame(frame);
    observer.disconnect();
    tokenizer?.dispose();
  }

  function schedule() {
    const active = tokenizer;
    if (stopped || !active || frame !== undefined || lineCount >= requestedLineCount) return;
    frame = requestAnimationFrame(() => void highlightChunk(active));
  }

  async function highlightChunk(active: DiffsStreamTokenizer) {
    const start = lineCount;
    const end = Math.min(start + FILE_READ_CHUNK_SIZE, requestedLineCount);
    try {
      // Ending each batch with a newline makes its lines stable while the lexer keeps its state.
      const update = await active.enqueue(source.slice(start, end).join("\n") + "\n");
      if (stopped) return;
      const lines: Array<HighlightedChunk[number]> = [];
      let line: ThemedToken[] = [];
      for (const token of update.stable) {
        if (token.content === "\n") {
          lines.push(
            line.map((part) => part.content).join("") === source[start + lines.length]
              ? line
              : undefined,
          );
          line = [];
        } else {
          line.push(token);
        }
      }
      if (lines.length !== end - start) {
        stop();
        return;
      }
      lineCount = end;
      chunks.push(lines);
      options.onChunks(chunks.slice());
      if (end === source.length) stop();
    } catch {
      stop();
      return;
    }
    frame = undefined;
    schedule();
  }

  for (const chunk of root.querySelectorAll(`[${CHUNK_END_ATTRIBUTE}]`)) observer.observe(chunk);
  options.tokenizer.then((created) => {
    if (created === null) {
      stop();
      return;
    }
    if (stopped) {
      created.dispose();
      return;
    }
    tokenizer = created;
    schedule();
  }, stop);
  return stop;
}
