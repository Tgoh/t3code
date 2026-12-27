import { githubHeadingSlug } from "@t3tools/shared/markdownStreamBlocks";
import type { Token, Tokens } from "marked";

import {
  chipLabel,
  fileLinkFromCode,
  fileLinkFromHref,
  fileLinkFromProse,
  fileLinkPathsKey,
  type IFileLinkHost,
  labelNamesFile,
  parentSuffixes,
  prosePathParts,
} from "./fileLinks";
import { collectFindRuns } from "./findRuns";
import {
  FRAGMENT_PREFIX,
  type IAnchor,
  type IFootnote,
  type IFootnoteBack,
  type IFootnoteRef,
  type IHeading,
  type IMarkdownFile,
} from "./markdownFileTokens";
import { everyToken, fileHtml, type IFootnoteScope, lexMarkdownFile } from "./markdownFootnotes";
import { decodeEntities, plainText } from "./markdownText";
import { blockTokens, containsHtml } from "./markdownTokens";
import { sanitizeFileHtml } from "./sanitize";

function headingText(tokens: readonly Token[]): string {
  return tokens
    .map((token) => {
      if (token.type === "image" || token.type === "html") return "";
      if (token.type === "footnoteRef") return String((token as unknown as IFootnoteRef).Number);
      const held = token as { tokens?: Token[]; text?: string };
      if (held.tokens !== undefined) return headingText(held.tokens);
      return token.type === "codespan" ? (held.text ?? "") : decodeEntities(held.text ?? "");
    })
    .join("");
}

/** The ids of a file's anchors, repeats of a heading numbered as GitHub does. */
export function anchorIds(anchors: readonly IAnchor[]): string[] {
  const taken = new Set(anchors.flatMap(({ Id }) => Id ?? []));
  const suffixes = new Map<string, number>();
  return anchors.map(({ Id, Slug }) => {
    if (Id !== null) return Id;
    let count = suffixes.get(Slug) ?? 0;
    let id = `${FRAGMENT_PREFIX}${Slug}`;
    while (taken.has(id)) {
      count++;
      id = `${FRAGMENT_PREFIX}${Slug}-${count}`;
    }
    suffixes.set(Slug, count);
    taken.add(id);
    return id;
  });
}

const withoutPrefix = (id: string) => {
  let bare = id;
  while (bare.startsWith(FRAGMENT_PREFIX)) bare = bare.slice(FRAGMENT_PREFIX.length);
  return bare;
};

export function fragmentOf(href: string): string {
  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    return href.slice(1);
  }
}

/** Which of these ids a `#…` link names, or -1. Links written with GitHub's prefix count too. */
export function findAnchor(ids: readonly string[], href: string): number {
  const fragment = fragmentOf(href);
  if (fragment === "") return -1;
  const exact = ids.indexOf(`${FRAGMENT_PREFIX}${fragment}`);
  if (exact !== -1) return exact;
  const bare = withoutPrefix(fragment);
  return ids.findIndex((id) => withoutPrefix(id) === bare);
}

/** Brings the place a `#…` link names into view, when it's under `root`. */
export function openFragment(href: string, root: Element) {
  const places = [...root.querySelectorAll("[id]")];
  const ids = places.map((place) => place.id);
  places[findAnchor(ids, href)]?.scrollIntoView({ block: "start" });
}

/** A previewed file's Markdown, with its footnotes and the ids its links name. */
export function readMarkdownFile(text: string, scope?: IFootnoteScope): IMarkdownFile {
  const blocks = lexMarkdownFile(text, scope);
  const anchors: IAnchor[] = [];
  const name: ((id: string) => void)[] = [];
  const held = new Map<Token | null, HTMLTemplateElement>();
  const addHtml = (key: Token | null, tokens: Token[]) => {
    // Not cleaned yet: a template runs and loads nothing, and cleaning has to be the last step.
    const template = document.createElement("template");
    template.innerHTML = fileHtml(tokens);
    held.set(key, template);
    for (const element of template.content.querySelectorAll("[id],h1,h2,h3,h4,h5,h6")) {
      const { id } = element;
      const slug = id === "" ? githubHeadingSlug(element.textContent ?? "") : "";
      if (id === "" && slug === "") continue;
      const own = id.startsWith(FRAGMENT_PREFIX) ? id : `${FRAGMENT_PREFIX}${id}`;
      anchors.push({ Id: id === "" ? null : own, Slug: slug });
      name.push((next) => (element.id = next));
    }
  };
  const whole = blocks.some((token) => token.type === "html");
  if (whole) addHtml(null, blocks);
  else
    for (const block of blocks) {
      if (containsHtml(block)) {
        addHtml(block, [block]);
        continue;
      }
      for (const token of everyToken([block])) {
        if (token.type !== "heading") continue;
        const slug = githubHeadingSlug(headingText(token.tokens ?? []));
        if (slug === "") continue;
        anchors.push({ Id: null, Slug: slug });
        name.push((id) => ((token as IHeading).Id = id));
      }
    }
  const ids = anchorIds(anchors);
  for (const [index, id] of ids.entries()) name[index]!(id);
  const markup = new Map<Token, string>();
  let wholeMarkup: string | null = null;
  for (const [block, template] of held) {
    const clean = sanitizeFileHtml(template.innerHTML);
    if (block === null) wholeMarkup = clean;
    else markup.set(block, clean);
  }
  return {
    Blocks: blocks,
    Markup: markup,
    Whole: wholeMarkup,
    Anchors: anchors,
    Ids: ids,
  };
}

const htmlText = (markup: string): string => {
  const { body } = new DOMParser().parseFromString(markup, "text/html");
  return collectFindRuns(body)
    .map((run) => run.Text)
    .join("\0");
};

/**
 * The text a file's Markdown shows, as find reads it from the DOM, for a piece that isn't in it.
 * Blocks are joined by "\0", so a query's spaces never match across them. Labels that only the
 * components add are missing, which a mounted piece's own count corrects.
 */
export function shownMarkdownText(
  file: IMarkdownFile,
  source: string,
  links: { Cwd: string | undefined; BaseDir: string | undefined; Host: IFileLinkHost },
): string {
  if (file.Whole !== null) return htmlText(file.Whole);
  const suffixes = parentSuffixes(fileLinkPathsKey(source, links.Cwd, links.BaseDir, links.Host));
  const shown: string[] = [];
  let text = "";
  const add = (value: string) => {
    const spaced = value.replace(/[ \t\n\r\f]+/g, " ");
    text += text.endsWith(" ") && spaced.startsWith(" ") ? spaced.slice(1) : spaced;
  };
  const flush = () => {
    if (text !== "") shown.push(text);
    text = "";
  };
  const inline = (tokens: readonly Token[], inLink: boolean) => {
    for (const token of tokens) {
      switch (token.type) {
        case "br":
          flush();
          break;
        case "image":
          break;
        case "footnoteRef":
          add(String((token as unknown as IFootnoteRef).Number));
          break;
        case "footnoteBack": {
          const { Occurrence } = token as unknown as IFootnoteBack;
          add(` ↩${Occurrence === 1 ? "" : Occurrence}`);
          break;
        }
        case "codespan": {
          const link = inLink
            ? null
            : fileLinkFromCode(token.text, links.Cwd, links.BaseDir, links.Host);
          add(link === null ? token.text : chipLabel(link, suffixes));
          break;
        }
        case "link": {
          const link = fileLinkFromHref(token.href, links.Cwd, links.BaseDir, links.Host);
          if (link !== null && labelNamesFile(plainText(token.tokens), token.href))
            add(chipLabel(link, suffixes));
          else inline(token.tokens ?? [], true);
          break;
        }
        case "escape":
          add(token.text);
          break;
        default: {
          const held = token as { tokens?: Token[]; text?: string };
          if (held.tokens !== undefined) {
            inline(held.tokens, inLink);
            break;
          }
          const plain = decodeEntities(held.text ?? "");
          if (inLink) {
            add(plain);
            break;
          }
          for (const part of prosePathParts(plain, links.Host.WindowsDrivePaths)) {
            const path = typeof part === "string" ? null : part.Path;
            const link = path === null ? null : fileLinkFromProse(path, links.Cwd, links.Host);
            add(link === null ? (path ?? (part as string)) : chipLabel(link, suffixes));
          }
        }
      }
    }
  };
  const block = (token: Token) => {
    flush();
    const markup = file.Markup.get(token);
    if (markup !== undefined) {
      const html = htmlText(markup);
      if (html !== "") shown.push(html);
      return;
    }
    switch (token.type) {
      case "code":
        if (token.text !== "") shown.push(token.text);
        break;
      case "table": {
        const { header, rows } = token as Tokens.Table;
        for (const cell of [...header, ...rows.flat()]) {
          inline(cell.tokens, false);
          flush();
        }
        break;
      }
      case "list":
      case "footnotes":
        for (const item of (token as { items: (Tokens.ListItem | IFootnote)[] }).items)
          for (const held of blockTokens(item.tokens)) block(held);
        break;
      case "blockquote":
        for (const held of blockTokens(token.tokens ?? [])) block(held);
        break;
      case "hr":
        break;
      default:
        inline([token], false);
    }
    flush();
  };
  for (const token of file.Blocks) block(token);
  return shown.join("\0");
}
