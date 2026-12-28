import { inlineCodeFilePathCandidate } from "@t3tools/shared/markdownLinks";
import { Marked, type Token, type Tokens } from "marked";

import {
  type IFootnote,
  type IFootnoteBack,
  type IFootnoteRef,
  type IFootnotes,
  noteBackLabel,
  noteId,
  noteRefId,
} from "./markdownFileTokens";
import { prosePathParts } from "./fileLinks";
import { alertLabel, alertTokens, type IAlertQuote } from "./markdownAlerts";
import { insightExtension } from "./markdownInsights";
import { type IMathReader, mathExtensions, readingFormulas } from "./markdownMath";
import { decodeEntities } from "./markdownText";
import {
  blockTasks,
  blockTokens,
  escapeHtml,
  htmlSource,
  separateListsFromLabels,
} from "./markdownTokens";

interface IFootnoteDefinition {
  type: "footnoteDef";
  raw: string;
  Key: string;
  tokens: Token[];
}

/** For one piece of a file: what the rest of the file says about its notes. */
export interface IFootnoteScope {
  Defined: ReadonlySet<string>;
  /** The labels referred to before this piece, in order. */
  Prior: readonly string[];
  /** The piece holds the notes themselves, and shows only them. */
  Section: boolean;
}

export const footnoteKey = (label: string) => label.toLowerCase().toUpperCase();

const LABEL = String.raw`\[\^((?:[^ \t\n\r\\[\]]|\\[^\r\n])+)\]`;
const REFERENCE = new RegExp(`^${LABEL}`);
const DEFINITION = new RegExp(`^ {0,3}${LABEL}:[ \\t]*`);
const DEFINITION_LINE = new RegExp(`^ {0,3}${LABEL}:`, "m");
const CONTINUED = /^(?: {4}| {0,3}\t)/;
/** A line that starts a block of its own, so it doesn't carry on a note's paragraph. */
const INTERRUPTS =
  /^ {0,3}(?:>|#{1,6}(?:[ \t]|$)|```|~~~|<[A-Za-z!/?]|[-*+][ \t]|\d{1,9}[.)][ \t])/;

function readDefinition(source: string) {
  const opened = DEFINITION.exec(source);
  if (opened === null) return null;
  const lines = source.split("\n");
  const body = [lines[0]!.slice(opened[0].length)];
  let taken = 1;
  let blanks = 0;
  for (const line of lines.slice(1)) {
    if (line.trim() === "") {
      blanks++;
      continue;
    }
    const indented = CONTINUED.exec(line);
    if (
      indented === null &&
      (blanks > 0 || body.at(-1)!.trim() === "" || DEFINITION.test(line) || INTERRUPTS.test(line))
    )
      break;
    body.push(...Array.from({ length: blanks }, () => ""), line.slice(indented?.[0].length ?? 0));
    taken += blanks + 1;
    blanks = 0;
  }
  const raw = lines.slice(0, taken).join("\n");
  return {
    Raw: taken < lines.length ? `${raw}\n` : raw,
    Key: footnoteKey(opened[1]!),
    Body: body.join("\n"),
  };
}

/**
 * Labels taken for a reference before their note arrives: numbers, and words but for a character
 * range such as `a-z`.
 */
const EXPECTED = /^(?:\d+|(?![A-Za-z]-)[A-Za-z][\w-]{2,})$/;

// Marked reads every block before any inline text, so a reference knows whether its note exists.
let defined = new Set<string>();
let pending = false;

/** Each task's place among those being drawn as HTML. */
let tasks = new Map<Tokens.ListItem, number>();

const parser = new Marked({
  renderer: {
    html: htmlSource,
    codespan: ({ text }) =>
      inlineCodeFilePathCandidate(text) === null
        ? false
        : `<code data-file-code>${escapeHtml(text)}</code>`,
    text(token) {
      if (("tokens" in token && token.tokens) || ("escaped" in token && token.escaped))
        return false;
      const parts = prosePathParts(decodeEntities(token.text));
      if (parts.length === 1 && typeof parts[0] === "string") return false;
      return parts
        .map((part) =>
          typeof part === "string"
            ? escapeHtml(part)
            : `<span data-file-path>${escapeHtml(part.Path)}</span>`,
        )
        .join("");
    },
    blockquote(token) {
      const { Alert, tokens } = token as IAlertQuote;
      if (Alert === undefined) return false;
      return `<blockquote role="note" data-markdown-alert="${Alert}"><p data-markdown-alert-label>${alertLabel(Alert)}</p>${this.parser.parse(tokens)}</blockquote>\n`;
    },
    // Marked's own writes `\` as `%5C`, which hides a drive path.
    link({ href, tokens }) {
      if (!href.includes("\\")) return false;
      const value = escapeHtml(href).replaceAll('"', "&quot;");
      return `<a href="${value}">${this.parser.parseInline(tokens)}</a>`;
    },
    // Marked's own puts the checkbox in the item's tokens, so drawing them again adds another.
    listitem(item) {
      if (!item.task) return false;
      const body = this.parser.parse(item.tokens, item.loose);
      const box = `<input type="checkbox" data-task="${tasks.get(item)}"${item.checked === true ? " checked" : ""}> `;
      return body.startsWith("<p>")
        ? `<li><p>${box}${body.slice(3)}</li>\n`
        : `<li>${box}${body}</li>\n`;
    },
  },
  extensions: [
    ...mathExtensions,
    insightExtension,
    {
      name: "footnoteDef",
      level: "block",
      // Asked for each paragraph, so it looks no further than that paragraph's end.
      start: (source) => {
        const end = source.indexOf("\n\n");
        return (end === -1 ? source : source.slice(0, end)).match(DEFINITION_LINE)?.index;
      },
      tokenizer(source) {
        const read = readDefinition(source);
        if (read === null) return undefined;
        defined.add(read.Key);
        const { top } = this.lexer.state;
        this.lexer.state.top = true;
        const tokens = this.lexer.blockTokens(read.Body, []);
        this.lexer.state.top = top;
        return { type: "footnoteDef", raw: read.Raw, Key: read.Key, tokens };
      },
      renderer: () => "",
    },
    {
      name: "footnoteRef",
      level: "inline",
      start: (source) => {
        const at = source.indexOf("[^");
        return at === -1 ? undefined : at;
      },
      tokenizer(source) {
        const read = REFERENCE.exec(source);
        const key = read === null ? "" : footnoteKey(read[1]!);
        if (read === null || !(defined.has(key) || (pending && EXPECTED.test(read[1]!))))
          return undefined;
        return { type: "footnoteRef", raw: read[0], Key: key, Number: 0, Occurrence: 0 };
      },
      renderer(token) {
        const ref = token as unknown as IFootnoteRef;
        return `<sup><a data-footnote-ref href="#${noteId(ref.Number)}" id="${noteRefId(ref.Number, ref.Occurrence)}">${ref.Number}</a></sup>`;
      },
    },
    {
      name: "footnoteBack",
      renderer(token) {
        const back = token as unknown as IFootnoteBack;
        const repeat = back.Occurrence === 1 ? "" : `<sup>${back.Occurrence}</sup>`;
        return ` <a data-footnote-backref aria-label="${noteBackLabel(back)}" href="#${noteRefId(back.Number, back.Occurrence)}">↩${repeat}</a>`;
      },
    },
    {
      name: "footnotes",
      renderer(token) {
        const { items } = token as unknown as IFootnotes;
        const notes = items.map(
          (note) => `<li id="${noteId(note.Number)}">${this.parser.parse(note.tokens)}</li>`,
        );
        return `<section data-footnotes aria-label="Footnotes"><ol>${notes.join("")}</ol></section>`;
      },
    },
  ],
});

/**
 * Each task's checkbox has its place among `blockTasks` of all these in `data-task`. Code and prose
 * that may name a file are marked for `RawHtml`.
 */
export function markdownHtml(tokens: Token[]): string {
  tasks = new Map(tokens.flatMap(blockTasks).map((item, index) => [item, index]));
  return parser.parser(tokens);
}

/** Every token under these, in reading order, but for what a note's definition holds. */
export function* everyToken(tokens: readonly Token[]): Generator<Token> {
  for (const token of tokens) {
    yield token;
    if (token.type === "footnoteDef") continue;
    const held = token as Partial<Pick<Tokens.Table, "header" | "rows">> & {
      items?: Token[];
      tokens?: Token[];
    };
    for (const cell of [...(held.header ?? []), ...(held.rows ?? []).flat()])
      yield* everyToken(cell.tokens);
    yield* everyToken(held.items ?? []);
    yield* everyToken(held.tokens ?? []);
  }
}

const ofType = <T extends { type: string }>(tokens: readonly Token[], type: T["type"]): T[] =>
  [...everyToken(tokens)].filter((token) => token.type === type) as unknown as T[];

function withBacks(tokens: Token[], number: number, count: number): Token[] {
  const backs = Array.from({ length: count }, (_, index) => ({
    type: "footnoteBack",
    raw: "",
    Number: number,
    Occurrence: index + 1,
  })) as Token[];
  const last = tokens.at(-1);
  if (last?.type === "paragraph")
    return [...tokens.slice(0, -1), { ...last, tokens: [...(last.tokens ?? []), ...backs] }];
  return [...tokens, { type: "text", raw: "", text: "", tokens: backs }];
}

/** A block's references, links back and notes, by number: what its source alone doesn't say. */
export function footnotePlaces(block: Token): string {
  let places = "";
  for (const token of everyToken([block])) {
    if (token.type === "footnote") places += `[${token.raw}]`;
    if (token.type !== "footnoteRef" && token.type !== "footnoteBack") continue;
    const { Number, Occurrence } = token as unknown as IFootnoteRef | IFootnoteBack;
    places += `${Number}.${Occurrence} `;
  }
  return places;
}

/**
 * A text's blocks, with its footnotes read. Each call makes new tokens, so a place in the text, such
 * as a note's number, can sit on its token.
 */
export function lexWithFootnotes(
  text: string,
  options: {
    /** A line break in a paragraph shows as one. */
    Breaks?: boolean;
    /** More text is coming, so a reference can still get its note. */
    Pending?: boolean;
    Scope?: IFootnoteScope | undefined;
  } = {},
): Token[] {
  const scope = options.Scope;
  defined = new Set(scope?.Defined);
  pending = options.Pending === true;
  const lexed = parser.lexer(separateListsFromLabels(text), {
    ...parser.defaults,
    breaks: options.Breaks === true,
  });
  const notes = new Map<string, IFootnoteDefinition>();
  for (const note of ofType<IFootnoteDefinition>(lexed, "footnoteDef"))
    if (!notes.has(note.Key)) notes.set(note.Key, note);
  const blocks = scope?.Section === true ? [] : blockTokens(lexed);

  const numbers = new Map<string, { Number: number; Count: number }>();
  const refer = (key: string) => {
    const held = numbers.get(key) ?? { Number: numbers.size + 1, Count: 0 };
    held.Count++;
    numbers.set(key, held);
    return held;
  };
  const number = (tokens: Token[]) => {
    for (const ref of ofType<IFootnoteRef>(tokens, "footnoteRef")) {
      const { Number, Count } = refer(ref.Key);
      ref.Number = Number;
      ref.Occurrence = Count;
    }
  };
  for (const key of scope?.Prior ?? []) refer(key);
  number(blocks);

  if (scope === undefined || scope.Section) {
    // A note can refer to a note not referred to yet, which joins the end of the list.
    for (const key of numbers.keys()) number(notes.get(key)?.tokens ?? []);
    const items = [...numbers].flatMap(([key, { Number, Count }]): IFootnote[] => {
      const note = notes.get(key);
      if (note === undefined) return [];
      const tokens = withBacks(blockTokens(note.tokens), Number, Count);
      return [{ type: "footnote", raw: note.raw, Number, tokens }];
    });
    if (items.length > 0)
      blocks.push({ type: "footnotes", raw: "", items } as unknown as Tokens.Generic);
  }
  return blocks;
}

/** A previewed file's blocks. `math` reads its formulas. */
export const lexMarkdownFile = (
  text: string,
  scope?: IFootnoteScope,
  math: IMathReader | null = null,
): Token[] =>
  readingFormulas(math?.(text) ?? [], () => alertTokens(lexWithFootnotes(text, { Scope: scope })));
