import { LOCAL_FILE_LINK_SCHEMES } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import DOMPurify from "dompurify";

import type { IColorScheme } from "./colorScheme";
import { isEditorLinkHref } from "./fileLinks";
import { viewHref } from "./Infrastructure/address";
import { imageSizeStyle } from "./markdownImage";
import { appOrigins } from "./userMessage";
import { workflowLinkView } from "./workflowLinks";

// Follows the tag list rehype-sanitize's default schema gives stock's assistant messages.
const ALLOWED_TAGS = [
  ..."h1 h2 h3 h4 h5 h6 br b i strong em a pre code img tt div ins del sup sub p ol ul".split(" "),
  ..."table thead tbody tfoot tr td th blockquote dl dt dd kbd q samp var hr ruby rt rp".split(" "),
  ..."li s strike summary details caption figure figcaption abbr bdo cite dfn mark small".split(
    " ",
  ),
  ..."span time wbr section input".split(" "),
];
const ALLOWED_ATTR =
  "id href src alt width height open colspan rowspan align start reversed checked".split(" ");

export const EXTERNAL_LINK = /^(?:https?:|mailto:)/i;

const THREAD_LINK_BASE =
  "inline rounded-sm border-0 bg-transparent p-0 font-medium [text-align:inherit] [&_svg]:size-[1em] [&>svg]:inline [&>:first-child]:mr-[0.2em] [&>:first-child]:align-[-0.15em]";

export const THREAD_LINK = `${THREAD_LINK_BASE} cursor-pointer text-(color:--thread-link)`;

// The anchor's colour comes from .chat-markdown a:not([href]), which it always sits under.
const THREAD_ANCHOR = `${THREAD_LINK_BASE} cursor-pointer`;

export const THREAD_LINK_UNAVAILABLE = `${THREAD_LINK_BASE} cursor-default text-inherit`;

let sharesPage = false;

const SCHEME_SOURCES = ["data-dark-src", "data-light-src"];
const COLOR_SCHEME_MEDIA = /^\s*\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)\s*$/i;
const FIRST_SRCSET_URL = /^[\t\n\f\r ]*([^\t\n\f\r ]+)/;

// Follows moveColorSchemeSourcesToImage in packages/shared/src/markdownHast.ts. The sources go with
// their <picture>, which isn't an allowed tag, and `showSchemeImages` picks among what's kept here.
DOMPurify.addHook("beforeSanitizeElements", (node) => {
  if (node.nodeName !== "PICTURE") return;
  const parts = [...(node as Element).children];
  const image = parts.find((part) => part.nodeName === "IMG");
  if (image === undefined) return;
  for (const source of parts) {
    if (source.nodeName !== "SOURCE") continue;
    const scheme = COLOR_SCHEME_MEDIA.exec(source.getAttribute("media") ?? "")?.[1]?.toLowerCase();
    const url = FIRST_SRCSET_URL.exec(source.getAttribute("srcset") ?? "")?.[1]?.replace(/,+$/, "");
    if (scheme === undefined || !url || image.hasAttribute(`data-${scheme}-src`)) continue;
    image.setAttribute(`data-${scheme}-src`, url);
  }
});

const imageDimension = (value: string | null): number | null => {
  const size = Number(value?.trim().replace(/px$/i, ""));
  return Number.isFinite(size) && size > 0 ? size : null;
};

// Follows authoredImageSizeStyle in apps/web/src/components/chat/ChatMarkdownMedia.tsx: one
// dimension alone is a limit, so it never enlarges the image.
function authoredSizeStyle(width: number | null, height: number | null) {
  if (width !== null && height !== null) return imageSizeStyle({ Width: width, Height: height });
  if (width !== null) return { "max-width": `min(100%, 30rem, ${width}px)` };
  if (height !== null) return { "max-height": `min(30rem, ${height}px)` };
  return undefined;
}

/** What an image can load from as it is. Anything else is a path, for `HtmlImage` to look up. */
const WEB_SOURCE = /^(?:https?:|data:|\/\/)/i;
const DRIVE_PATH = /^[a-z]:[\\/]/i;

const isThreadHref = (href: string) => parseThreadLinkHref(href, appOrigins()) !== null;

// Any other href may be a file path an agent named, and following it would leave the app and lose
// drafts. It's taken before the cleaning, which drops `C:/a.ts` and `a.ts:4` as unknown schemes.
DOMPurify.addHook("beforeSanitizeAttributes", (node) => {
  // This hook gets text nodes too, whatever its type says.
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  // The source's own markers would make a link of what doesn't look like one.
  node.removeAttribute("data-thread-href");
  node.removeAttribute("data-file-href");
  node.removeAttribute("data-workflow-href");
  node.removeAttribute("data-file-src");
  if (node.nodeName === "IMG") {
    const sources = ["src", ...SCHEME_SOURCES].map((name) => node.getAttribute(name)?.trim() ?? "");
    if (!sources.some((source) => source !== "" && !WEB_SOURCE.test(source))) return;
    node.removeAttribute("src");
    node.setAttribute("data-file-src", sources[0]!);
  }
  if (node.nodeName !== "A") return;
  const href = node.getAttribute("href")?.trim() ?? "";
  if (href === "" || href.startsWith("#")) return;
  if (isThreadHref(href) || EXTERNAL_LINK.test(href) || isEditorLinkHref(href)) return;
  if (workflowLinkView(href) !== null) return;
  node.removeAttribute("href");
  node.setAttribute("data-file-href", href);
});

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (sharesPage && node.id !== "") {
    node.setAttribute("data-fragment", node.id);
    node.removeAttribute("id");
  }
  if (node.hasAttribute("data-markdown-alert")) node.setAttribute("role", "note");
  const width = imageDimension(node.getAttribute("width"));
  const height = imageDimension(node.getAttribute("height"));
  node.removeAttribute("width");
  node.removeAttribute("height");
  if (node.nodeName === "IMG") {
    for (const [name, value] of Object.entries(authoredSizeStyle(width, height) ?? {}))
      (node as HTMLElement).style.setProperty(name, String(value));
    for (const name of SCHEME_SOURCES) {
      const url = node.getAttribute(name);
      if (url === null || (node.hasAttribute("data-file-src") && DRIVE_PATH.test(url))) continue;
      if (!ALLOWED_URI_REGEXP.test(url) && !/^data:image\//i.test(url)) node.removeAttribute(name);
    }
  }
  if (node.nodeName === "INPUT") {
    // As in rehype-sanitize's default schema, every input is a checkbox that can't be ticked.
    node.setAttribute("type", "checkbox");
    node.setAttribute("disabled", "");
    if (node.hasAttribute("data-task")) node.closest("li")?.setAttribute("class", "task-list-item");
  }
  if (node.nodeName !== "A") return;
  const href = node.getAttribute("href");
  if (href === null || href.startsWith("#")) return;
  if (isThreadHref(href)) {
    node.removeAttribute("href");
    node.setAttribute("data-thread-href", href);
    node.setAttribute("class", THREAD_ANCHOR);
  } else if (EXTERNAL_LINK.test(href)) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  } else {
    const run = workflowLinkView(href);
    if (run === null) return;
    node.setAttribute("href", viewHref(run));
    node.setAttribute("data-workflow-href", href);
  }
});

// DOMPurify's default URI pattern, plus the editors' own schemes so their file links survive.
const ALLOWED_URI_REGEXP = new RegExp(
  `^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|${LOCAL_FILE_LINK_SCHEMES.join("|")}):|[^a-z]|[a-z+.\\-]+(?:[^a-z+.\\-:]|$))`,
  "i",
);

const OPTIONS = {
  ALLOWED_TAGS,
  ALLOWED_ATTR,
  ALLOWED_URI_REGEXP,
  ADD_ATTR: ["target", "rel"],
  // Gives each id FRAGMENT_PREFIX.
  SANITIZE_NAMED_PROPS: true,
};

function sanitize(html: string, shared: boolean): string {
  sharesPage = shared;
  try {
    return DOMPurify.sanitize(html, OPTIONS);
  } finally {
    sharesPage = false;
  }
}

/** For a message, whose ids become `data-fragment`, since other messages can have the same ones. */
export const sanitizeHtml = (html: string): string => sanitize(html, true);

export const sanitizeFileHtml = (html: string): string => sanitize(html, false);

const authoredSources = new WeakMap<Element, string | null>();

/** Points each image a `<picture>` gave one per colour scheme at the one for `scheme`. */
export function showSchemeImages(container: Element, scheme: IColorScheme): void {
  const selector = SCHEME_SOURCES.map((name) => `img[${name}]`).join();
  for (const image of container.querySelectorAll(selector)) {
    if (!authoredSources.has(image)) authoredSources.set(image, image.getAttribute("src"));
    const src = image.getAttribute(`data-${scheme}-src`) ?? authoredSources.get(image) ?? null;
    if (src === null) image.removeAttribute("src");
    else if (src !== image.getAttribute("src")) image.setAttribute("src", src);
  }
}
