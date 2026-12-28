import {
  expandGithubEmojiAliases,
  type PullRequestBodySegment,
  splitPullRequestBody,
} from "@t3tools/client-runtime/pull-request-markdown";
import {
  changeRequestReferenceAutolinker,
  type ReferenceAutolinker,
} from "@t3tools/client-runtime/pull-request-references";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { PullRequestDetail } from "@t3tools/contracts";
import { Marked, type Token, type Tokens } from "marked";

import { alertQuote } from "./markdownAlerts";
import { everyToken } from "./markdownFootnotes";
import { decodeEntities } from "./markdownText";

// Follows pullRequestMarkdownExtensions, splitPullRequestBody and pullRequestCommentPreview in
// apps/web/src/components/pullRequest/pullRequestMarkdown.logic.ts.

/** How the pull request's host writes Markdown, and where its files are read. */
export interface IHostMarkdown {
  References: ReferenceAutolinker | null;
  Emoji: boolean;
  /** A line break in the text breaks the line. */
  Breaks: boolean;
  /** The checkout whose account the server reads the host's files with. */
  Cwd: string;
  Repository: string;
}

export function hostMarkdown(
  detail: Pick<PullRequestDetail, "provider" | "url" | "workspaceRoot" | "repository">,
): IHostMarkdown {
  const host = sourceControlClients.find(detail.provider);
  return {
    References: changeRequestReferenceAutolinker(detail),
    Emoji: host?.githubEmoji === true,
    Breaks: host?.hardLineBreaks === true,
    Cwd: detail.workspaceRoot,
    Repository: detail.repository,
  };
}

const text = (value: string): Tokens.Text => ({
  type: "text",
  raw: value,
  text: value,
  escaped: false,
});

function hostText(token: Tokens.Text, host: IHostMarkdown, inLink: boolean): Token[] {
  const shown = (value: string) => (host.Emoji ? expandGithubEmojiAliases(value) : value);
  const links = inLink ? [] : (host.References?.(token.text) ?? []);
  if (links.length === 0) {
    const value = shown(token.text);
    return [value === token.text ? token : { ...token, text: value }];
  }
  const out: Token[] = [];
  let at = 0;
  for (const link of links) {
    if (link.index > at) out.push(text(shown(token.text.slice(at, link.index))));
    out.push({
      type: "link",
      raw: link.text,
      href: link.url,
      title: null,
      text: link.label,
      tokens: [text(link.label)],
    } as Tokens.Link);
    at = link.index + link.text.length;
  }
  if (at < token.text.length) out.push(text(shown(token.text.slice(at))));
  return out;
}

/**
 * The host's own references, such as `#123` and `@name`, as links, its emoji names as emoji, and
 * its `[!NOTE]` quotes as notes.
 */
export function hostTokens(tokens: readonly Token[], host: IHostMarkdown, inLink = false): Token[] {
  let htmlLinks = 0;
  return tokens.flatMap((token): Token[] => {
    const linked = inLink || htmlLinks > 0;
    if (token.type === "html") {
      if (/^<a[\s>]/iu.test(token.raw)) htmlLinks += 1;
      else if (/^<\/a\s*>/iu.test(token.raw)) htmlLinks = Math.max(0, htmlLinks - 1);
      return [token];
    }
    if (token.type === "table") {
      const { header, rows } = token as Tokens.Table;
      const cell = (held: Tokens.TableCell) => ({
        ...held,
        tokens: hostTokens(held.tokens, host, linked),
      });
      return [{ ...token, header: header.map(cell), rows: rows.map((row) => row.map(cell)) }];
    }
    if (token.type === "list" || token.type === "footnotes") {
      const items = (token as unknown as { items: Token[] }).items.map((item) => ({
        ...item,
        tokens: hostTokens((item as Tokens.ListItem).tokens, host, linked),
      }));
      return [{ ...token, items } as Token];
    }
    if (token.type === "blockquote") {
      const quote = alertQuote(token as Tokens.Blockquote);
      return [{ ...quote, tokens: hostTokens(quote.tokens, host, linked) }];
    }
    const held = token as { tokens?: Token[] };
    if (held.tokens !== undefined)
      return [
        {
          ...token,
          tokens: hostTokens(held.tokens, host, linked || token.type === "link"),
        } as Token,
      ];
    return token.type === "text" ? hostText(token as Tokens.Text, host, linked) : [token];
  });
}

const parser = new Marked();

/** The body's link definitions, one to a line, for each piece it's cut into to resolve. */
const definitions = (body: string): string[] =>
  Object.entries(parser.lexer(body).links).map(([label, { href, title }]) => {
    const target = `[${label}]: <${href ?? ""}>`;
    return title ? `${target} "${title.replaceAll('"', '\\"')}"` : target;
  });

/**
 * A body's text with the images, videos and files that stand on their own lifted out of it. One
 * with footnotes stays whole, since a note and what cites it could fall in different pieces.
 */
export const bodySegments = (body: string): ReadonlyArray<PullRequestBodySegment> =>
  body.includes("[^")
    ? [{ id: "markdown:0", kind: "markdown", text: body, sourceOffset: 0 }]
    : splitPullRequestBody(body, definitions);

const LINE_TOKENS = new Set(["paragraph", "heading", "list_item"]);
const LEAF_TOKENS = new Set(["text", "escape", "codespan", "code", "image"]);

/** A comment's words on one line, for its folded card. */
export function commentPreview(body: string, provider: PullRequestDetail["provider"]): string {
  const source = body.replace(/<(style|script|template)\b[\s\S]*?<\/\1\s*>/giu, "");
  const words: string[] = [];
  for (const token of everyToken(parser.lexer(source))) {
    const held = token as { tokens?: Token[]; text?: string; raw: string };
    if (token.type === "html") words.push(held.raw.replace(/<!--[\s\S]*?(?:-->|$)|<[^>]*>/gu, " "));
    else if (token.type === "br" || token.type === "space") words.push(" ");
    else if (held.tokens !== undefined) words.push(LINE_TOKENS.has(token.type) ? " " : "");
    else if (LEAF_TOKENS.has(token.type)) words.push(held.text ?? "");
  }
  const line = decodeEntities(words.join("")).replace(/\s+/gu, " ").trim();
  return sourceControlClients.get(provider).githubEmoji === true
    ? expandGithubEmojiAliases(line)
    : line;
}
