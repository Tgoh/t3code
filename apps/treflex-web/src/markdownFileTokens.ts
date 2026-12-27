import type { Token, Tokens } from "marked";

// What Markdown.tsx needs to draw a previewed file. Reading one stays out of the startup script.

/** Kept off ids from a file, so they can't stand in for the app's own. */
export const FRAGMENT_PREFIX = "user-content-";

export interface IHeading extends Tokens.Heading {
  Id?: string;
}

export interface IFootnoteRef {
  type: "footnoteRef";
  raw: string;
  Key: string;
  Number: number;
  /** Which of the references to this note it is, from 1. */
  Occurrence: number;
}

/** A note's link back to one of its references. */
export interface IFootnoteBack extends Omit<IFootnoteRef, "type" | "Key"> {
  type: "footnoteBack";
}

export interface IFootnote {
  type: "footnote";
  raw: string;
  Number: number;
  tokens: Token[];
}

/** The notes a file refers to, shown as its last block. */
export interface IFootnotes {
  type: "footnotes";
  raw: string;
  items: IFootnote[];
}

/** A place a link can name: a heading, by its text, or whatever has an id of its own. */
export interface IAnchor {
  Id: string | null;
  Slug: string;
}

export interface IMarkdownFile {
  Blocks: Token[];
  /** The markup of each block that holds raw HTML. */
  Markup: ReadonlyMap<Token, string>;
  /** Set when raw HTML can span blocks, so they can't be shown one by one. */
  Whole: string | null;
  Anchors: readonly IAnchor[];
  /** `Anchors`' ids in this text alone. */
  Ids: readonly string[];
}

export const noteId = (number: number) => `${FRAGMENT_PREFIX}fn-${number}`;
export const noteRefId = (number: number, occurrence: number) =>
  `${FRAGMENT_PREFIX}fnref-${number}${occurrence === 1 ? "" : `-${occurrence}`}`;
export const noteBackLabel = (back: IFootnoteBack) =>
  `Back to reference ${back.Number}${back.Occurrence === 1 ? "" : `-${back.Occurrence}`}`;
