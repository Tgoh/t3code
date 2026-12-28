// By path, as in stockFiles.ts, because only apps/web depends on Words.
import { init, renderToHtml } from "../../web/node_modules/@pierre/words/dist/core.js";
import wasm from "../../web/node_modules/@pierre/words/dist/words.wasm.mjs";

import type { IFormula } from "./markdownMath";

init(await WebAssembly.compile(wasm));

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Raw HTML comes out escaped, so every <svg> is a formula's.
const DRAWN = /<svg xmlns="[^"]*" data-sourcepos="(\d+)-(\d+)"[\s\S]*?<\/svg>/g;

/** Only a quote's and a list's markers come before it on its line. */
const LINE_START = /(?:^|\n)[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*$/;

export function readMath(text: string, texDelimiters: boolean): IFormula[] {
  const source = text.replace(/\r\n?/g, "\n");
  const bytes = encoder.encode(source);
  const html = decoder.decode(
    renderToHtml(source, {
      math: true,
      texDelimiters,
      escapeHtml: true,
      sourcePositions: true,
      // As in stock, since these decide where a formula can start.
      cjk: true,
      windowsPaths: true,
      autolinkBoundaries: true,
    }),
  );
  return [...html.matchAll(DRAWN)].map((match) => {
    const [svg, start, end] = match;
    const from = Number(start);
    const before = decoder.decode(bytes.subarray(Math.max(0, from - 200), from));
    const inParagraph =
      html.lastIndexOf("<p>", match.index) > html.lastIndexOf("</p>", match.index);
    return {
      Source: decoder.decode(bytes.subarray(from, Number(end))),
      Block: svg.includes('style="display:block') && !inParagraph && LINE_START.test(before),
      Svg: svg,
    };
  });
}
