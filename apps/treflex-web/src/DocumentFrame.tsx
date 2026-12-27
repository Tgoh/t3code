import DOMPurify from "dompurify";
import { createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { pageTheme } from "./HtmlRender";
import { documentPageCss, documentPageHtml, previewHtml } from "./officeStock";
import { colorScheme } from "./Preferences";

// Follows apps/web/src/components/files/DocumentPages.tsx.

const ALLOWED_TAGS = [
  ..."p h1 h2 h3 h4 h5 h6 div span strong b em i u s ul ol li blockquote pre code".split(" "),
  ..."table thead tbody tr th td caption figure figcaption br hr sub sup dl dt dd".split(" "),
  ..."img ruby rt rp".split(" "),
];
const ALLOWED_ATTR = [
  ..."src alt colspan rowspan start reversed value".split(" "),
  "data-odf-whitespace",
  "data-odf-normal-weight",
  "data-odf-normal-style",
  "data-odf-unmarked",
  "data-odf-bullet",
  "data-odf-prefix",
  "data-odf-suffix",
  "data-odf-format",
  "data-rtf-whitespace",
];
const DATA_IMAGE =
  /^data:image\/(png|jpe?g|gif|webp);base64,[a-z\d+/\t\n\f\r ]*(?:=[\t\n\f\r ]*){0,2}$/i;

// Its own instance: the hook in sanitize.ts would apply to the shared one.
const purifier = DOMPurify(window);

export function sanitizeDocumentHtml(source: string): string {
  const fragment = purifier.sanitize(source, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS,
    ADD_ATTR: (attribute, tag) => attribute === "type" && tag === "ol",
    ALLOWED_ATTR,
  });
  for (const image of fragment.querySelectorAll("img")) {
    if (!DATA_IMAGE.test(image.getAttribute("src") ?? "")) image.remove();
  }
  const container = document.createElement("div");
  container.append(fragment);
  return container.innerHTML;
}

/** The page that shows `html` in a sandboxed frame, in the app's colours. */
export function createDocumentPage(source: {
  html: () => string;
  zoom: () => number;
  /** Saved output, which fills its frame instead of sitting on a page. */
  output: boolean;
}): () => string {
  const environment = useProvider(Environment);
  const scheme = useSelect(colorScheme, environment);
  const content = createMemo(() => sanitizeDocumentHtml(source.html()));
  return createMemo(() => {
    const { variables } = pageTheme(scheme());
    return previewHtml(documentPageHtml, {
      css: documentPageCss,
      theme: scheme(),
      background: variables["--background"]!,
      foreground: variables["--foreground"]!,
      card: variables["--card"]!,
      border: variables["--border"]!,
      zoom: String(source.zoom()),
      output: String(source.output),
      content: content(),
    });
  });
}

/** Untrusted saved output, as tall as its content. */
export function DocumentFrame(props: {
  html: string;
  title: string;
  /** Holds the place until the content is measured. */
  estimatedHeight: number;
}) {
  const [height, setHeight] = createSignal(untrack(() => props.estimatedHeight));
  let observer: ResizeObserver | undefined;
  onCleanup(() => observer?.disconnect());
  const page = createDocumentPage({ html: () => props.html, zoom: () => 1, output: true });
  const follow = (frame: HTMLIFrameElement) => {
    observer?.disconnect();
    const view = frame.contentWindow;
    const inner = frame.contentDocument;
    if (view === null || !inner?.body) return;
    const { body, documentElement: root } = inner;
    const measure = () => {
      // A classic horizontal scrollbar belongs to the frame's viewport, outside the body.
      const scrollbar = Math.max(0, view.innerHeight - root.clientHeight);
      const measured = Math.ceil(body.getBoundingClientRect().height) + scrollbar;
      if (measured > 0) setHeight(measured);
    };
    observer = new ResizeObserver(measure);
    observer.observe(body);
    observer.observe(root);
    measure();
  };
  return (
    <iframe
      title={props.title}
      srcdoc={page()}
      // Same-origin access lets this page measure the output; scripts remain blocked.
      sandbox="allow-same-origin"
      onLoad={(event) => follow(event.currentTarget)}
      style={{ height: `${height()}px` }}
      class="block w-full border-0"
    />
  );
}
