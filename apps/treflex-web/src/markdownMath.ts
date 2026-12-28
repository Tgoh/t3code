import DOMPurify from "dompurify";
import type { TokenizerAndRendererExtension, Tokens } from "marked";

import { escapeHtml } from "./markdownTokens";

// Follows the math in apps/web/src/markdown/wordsHast.ts: `sanitizeMath`, `mathWrapper` and
// `markdownMathRanges`. Words, stock's own parser, says what is a formula and draws it.

/** A formula Words read in a text. */
export interface IFormula {
  /** As written, its delimiters included. */
  Source: string;
  /** Stands on lines of its own, rather than in a paragraph. */
  Block: boolean;
  /** Not cleaned. */
  Svg: string;
}

/** The formulas in a text. */
export type IMathReader = (text: string) => IFormula[];

export interface IMathToken extends Tokens.Generic {
  Formula: IFormula;
}

/** Whether to load Words for a text at all: a cheap test that can only be wrong by saying yes. */
export const mayHaveMath = (text: string): boolean =>
  text.indexOf("$") !== text.lastIndexOf("$") ||
  text.includes("\\(") ||
  text.includes("\\[") ||
  /(?:`{3,}|~{3,})[ \t]*math\b/.test(text);

let readers: { WithTex: IMathReader; DollarsOnly: IMathReader } | null = null;

/**
 * The same reader each time, or null until `loadMath` has finished once. `texDelimiters` also reads
 * `\(…\)` and `\[…\]`.
 */
export const readyMath = (texDelimiters: boolean): IMathReader | null =>
  readers === null ? null : texDelimiters ? readers.WithTex : readers.DollarsOnly;

export async function loadMath(): Promise<void> {
  const { readMath } = await import("./mathReader");
  readers ??= {
    WithTex: (text) => readMath(text, true),
    DollarsOnly: (text) => readMath(text, false),
  };
}

// Marked's extensions take no options, so what they look for is set while a text is read.
let formulas: readonly IFormula[] = [];

/** Runs `read`, in which `mathExtensions` find these formulas. */
export function readingFormulas<T>(found: readonly IFormula[], read: () => T): T {
  formulas = found;
  try {
    return read();
  } finally {
    formulas = [];
  }
}

const LINE_PREFIX = /[ \t>]*/y;

const afterPrefix = (text: string, at: number): number => {
  LINE_PREFIX.lastIndex = at;
  LINE_PREFIX.test(text);
  return LINE_PREFIX.lastIndex;
};

/**
 * How much of `text` the formula takes from its start, or 0. Marked has already taken a quote's and
 * a list's prefixes off each line, and a table's `\|` is `|`, where the formula has them as written.
 */
function lengthAtStart(text: string, formula: string): number {
  let at = 0;
  for (let index = 0; index < formula.length;) {
    if (formula[index] === text[at]) {
      index += 1;
      at += 1;
      if (formula[index - 1] === "\n") {
        index = afterPrefix(formula, index);
        at = afterPrefix(text, at);
      }
    } else if (formula[index] === "\\" && formula[index + 1] === "|" && text[at] === "|") {
      index += 1;
    } else return 0;
  }
  return at;
}

function formulaAt(text: string, among: readonly IFormula[]) {
  let found: { Formula: IFormula; Length: number } | null = null;
  for (const formula of among) {
    const length = lengthAtStart(text, formula.Source);
    if (length > (found?.Length ?? 0)) found = { Formula: formula, Length: length };
  }
  return found;
}

const BLOCK_OPENING = /\n(?= {0,3}(?:\$\$|\\\[|`{3,}|~{3,}))/g;

function blockAt(text: string) {
  const indent = /^ {0,3}/.exec(text)![0].length;
  const found = formulaAt(
    text.slice(indent),
    formulas.filter((formula) => formula.Block),
  );
  if (found === null) return null;
  const end = /^[ \t]*(?:\n|$)/.exec(text.slice(indent + found.Length));
  return end === null
    ? null
    : { Formula: found.Formula, Raw: text.slice(0, indent + found.Length + end[0].length) };
}

/** A name a message can't write, so none can pass its own markup off as a formula's. */
const MARKER = `data-math-${Math.random().toString(36).slice(2)}`;

const marked = (token: unknown): string =>
  `<span ${MARKER}="${escapeHtml((token as IMathToken).Formula.Svg).replaceAll('"', "&quot;")}"></span>`;

export const mathExtensions: TokenizerAndRendererExtension[] = [
  {
    name: "mathBlock",
    level: "block",
    start(text) {
      if (!formulas.some((formula) => formula.Block)) return undefined;
      for (const { index } of text.matchAll(BLOCK_OPENING))
        if (blockAt(text.slice(index + 1)) !== null) return index + 1;
      return undefined;
    },
    tokenizer(text) {
      const found = formulas.length === 0 ? null : blockAt(text);
      return found === null
        ? undefined
        : { type: "mathBlock", raw: found.Raw, text: found.Raw, Formula: found.Formula };
    },
    renderer: marked,
  },
  {
    name: "math",
    level: "inline",
    start(text) {
      const at = formulas.length === 0 ? -1 : text.search(/\$|\\[([]/);
      return at === -1 ? undefined : at;
    },
    tokenizer(text) {
      if (formulas.length === 0 || (text[0] !== "$" && text[0] !== "\\")) return undefined;
      const found = formulaAt(text, formulas);
      if (found === null || (text[0] === "$" && /^\d/.test(text.slice(found.Length))))
        return undefined;
      const raw = text.slice(0, found.Length);
      return { type: "math", raw, text: raw, Formula: found.Formula };
    },
    renderer: marked,
  },
];

const TAGS = ["svg", "g", "text", "tspan", "rect", "path"];
const ATTRIBUTES = [
  "xmlns",
  "width",
  "height",
  "viewBox",
  "fill",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "role",
  "aria-label",
  "x",
  "y",
  "dx",
  "dy",
  "d",
  "transform",
  "stroke",
  "stroke-width",
  "text-anchor",
  "style",
];
const STYLE = /^(?:display|vertical-align|overflow|margin|white-space)$/;

let purifier: ReturnType<typeof DOMPurify> | undefined;

/** An instance of its own: the shared one's hooks take an element's width and height off. */
function mathPurifier() {
  if (purifier !== undefined) return purifier;
  purifier = DOMPurify(window);
  purifier.addHook("uponSanitizeAttribute", (_node, data) => {
    if (data.attrName !== "style") return;
    data.attrValue = data.attrValue
      .split(";")
      .filter((rule) => STYLE.test(rule.split(":")[0]!.trim()))
      .join(";");
  });
  return purifier;
}

const SCROLL =
  "max-w-full overflow-x-auto overflow-y-hidden py-0.75 in-[.chat-markdown-table-container]:max-w-none in-[.chat-markdown-table-container]:overflow-visible";
const DISPLAY = `chat-markdown-math-display block px-0.5 ${SCROLL}`;
// The system's math font can reach past the drawing's box by about 0.2em.
const INLINE = `inline-block align-middle px-[0.25em] ${SCROLL}`;

/** The drawn formula, which copies as its TeX. */
export function mathElement(source: string): HTMLElement {
  const wrapper = document.createElement("span");
  wrapper.append(
    mathPurifier().sanitize(source, {
      ALLOWED_TAGS: TAGS,
      ALLOWED_ATTR: ATTRIBUTES,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      RETURN_DOM_FRAGMENT: true,
    }),
  );
  const svg = wrapper.querySelector("svg");
  const tex = svg?.getAttribute("aria-label")?.trim() ?? "";
  const display = svg?.style.display === "block";
  wrapper.dir = "ltr";
  wrapper.className = display ? DISPLAY : INLINE;
  wrapper.dataset.markdownMath = display ? "display" : "inline";
  wrapper.dataset.markdownCopy = display ? `\\[\n${tex}\n\\]\n\n` : `\\(${tex}\\)`;
  return wrapper;
}

/** Draws the formulas among sanitized HTML, which the sanitizer would have taken out. */
export function drawMath(container: Element): void {
  for (const place of container.querySelectorAll(`[${MARKER}]`))
    place.replaceWith(mathElement(place.getAttribute(MARKER)!));
}
