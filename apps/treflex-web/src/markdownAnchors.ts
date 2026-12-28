import { githubHeadingSlug } from "@t3tools/shared/markdownStreamBlocks";
import type { Token } from "marked";

import { FRAGMENT_PREFIX, type IAnchor, type IFootnoteRef } from "./markdownFileTokens";
import { decodeEntities } from "./markdownText";

/** The text a heading's id is made from, which its chips can show differently. */
export function headingText(tokens: readonly Token[]): string {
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

/** The ids of a text's anchors, repeats of a heading numbered as GitHub does. */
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

/** The tokens of each heading a component drew. */
export const headingTokens = new WeakMap<Element, () => readonly Token[]>();

/**
 * The place a message's `#…` link names. Messages share a page, so none of their places has an
 * `id`: headings are numbered here, within the message, and the rest have `data-fragment`.
 */
export function messageFragment(href: string, message: Element): Element | undefined {
  const places: Element[] = [];
  const anchors: IAnchor[] = [];
  for (const place of message.querySelectorAll<HTMLElement>("[data-fragment],h1,h2,h3,h4,h5,h6")) {
    const id = place.dataset.fragment ?? null;
    const tokens = headingTokens.get(place)?.();
    const text = tokens === undefined ? (place.textContent ?? "") : headingText(tokens);
    const slug = id === null ? githubHeadingSlug(text) : "";
    if (id === null && slug === "") continue;
    places.push(place);
    anchors.push({ Id: id, Slug: slug });
  }
  return places[findAnchor(anchorIds(anchors), href)];
}

export const openMessageFragment = (href: string, message: Element): void =>
  messageFragment(href, message)?.scrollIntoView({ block: "start" });
