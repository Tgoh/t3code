import DOMPurify from "dompurify";
import type { DiagramType, MathResolver, MountOptions } from "pele/lazy";

// Follows MermaidViewer.tsx in apps/web/src/components/files and MermaidDiagram.tsx in
// apps/web/src/components/chat.

/**
 * Pele lays a diagram out in the page before its SVG is sanitized, so a file whose syntax could
 * start a request is refused first. Node metadata is YAML, whose escaped or aliased image keys a
 * pattern can't find, so all of it is refused.
 */
export const mayLoadResources = (source: string): boolean =>
  /%%\s*\{|^\s*---|<\/?[A-Za-z]|<[!?]|@\s*\{|\b(?:img|image)\s*:|url\s*\(|@import|(?:https?|data|blob|file):/im.test(
    source,
  );

let mathLoad: Promise<MathResolver | null> | null = null;

function loadMath(): Promise<MathResolver | null> {
  mathLoad ??= import("katex").then(
    ({ default: katex }) => {
      const typeset = new Map<string, ReturnType<MathResolver>>();
      let probe: HTMLDivElement | null = null;
      return (tex, size) => {
        const key = `${size}:${tex}`;
        if (typeset.has(key)) return typeset.get(key);
        let markup: ReturnType<MathResolver> = null;
        try {
          if (probe === null) {
            probe = document.createElement("div");
            probe.style.cssText =
              "position:absolute;left:-9999px;visibility:hidden;display:inline-block;white-space:nowrap";
            document.body.append(probe);
          }
          probe.style.fontSize = `${size}px`;
          probe.innerHTML = katex.renderToString(tex, {
            displayMode: true,
            output: "mathml",
            throwOnError: true,
            // No \href, \url, \htmlClass or other command that emits active HTML.
            trust: false,
            strict: "ignore",
            maxSize: 20,
            maxExpand: 1000,
          });
          const expression = probe.querySelector("math");
          // It repeats the TeX source, whose text the sanitizer would keep.
          expression?.querySelector("annotation")?.remove();
          if (expression) {
            const { width, height } = expression.getBoundingClientRect();
            markup = { html: expression.outerHTML, width, height };
          }
        } catch {
          // Unsupported TeX stays readable as its source.
        }
        typeset.set(key, markup);
        return markup;
      };
    },
    () => null,
  );
  return mathLoad;
}

/** What KaTeX emits, without `semantics` and `annotation`, and `mglyph`, which is an image. */
const MATHML_TAGS = new Set([
  "math",
  "menclose",
  "mfrac",
  "mi",
  "mlabeledtr",
  "mn",
  "mo",
  "mover",
  "mpadded",
  "mphantom",
  "mroot",
  "mrow",
  "mspace",
  "msqrt",
  "mstyle",
  "msub",
  "msubsup",
  "msup",
  "mtable",
  "mtd",
  "mtext",
  "mtr",
  "munder",
  "munderover",
]);
/** What KaTeX sets on those, beyond the attributes the sanitizer's profiles already allow. */
const MATHML_ATTRIBUTES = new Set([
  "accent",
  "accentunder",
  "columnalign",
  "columnlines",
  "columnspacing",
  "depth",
  "displaystyle",
  "fence",
  "largeop",
  "linebreak",
  "linethickness",
  "lspace",
  "mathbackground",
  "mathcolor",
  "mathsize",
  "mathvariant",
  "maxsize",
  "minsize",
  "notation",
  "rowlines",
  "rowspacing",
  "rspace",
  "scriptlevel",
  "separator",
  "stretchy",
  "voffset",
]);

const FORBIDDEN_ATTRIBUTES = ["href", "xlink:href", "src", "srcset"];

// The shared instance has the hooks in sanitize.ts, which take every element's width and height.
const purifier = DOMPurify(window);

const sanitizeDiagram = (svg: string): Node =>
  purifier.sanitize(svg, {
    FORBID_ATTR: FORBIDDEN_ATTRIBUTES,
    FORBID_TAGS: ["a", "image", "foreignObject", "style"],
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM_FRAGMENT: true,
  });

const sanitizeMathDiagram = (svg: string): Node =>
  purifier.sanitize(svg, {
    // Pele puts a MathML label in a <foreignObject>, with an HTML <div> around it.
    ADD_TAGS: ["foreignObject", ...MATHML_TAGS],
    ADD_ATTR: (attribute, tagName) => MATHML_TAGS.has(tagName) && MATHML_ATTRIBUTES.has(attribute),
    HTML_INTEGRATION_POINTS: { foreignobject: true },
    FORBID_ATTR: FORBIDDEN_ATTRIBUTES,
    FORBID_TAGS: ["a", "img", "image", "script", "style"],
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    RETURN_DOM_FRAGMENT: true,
  });

type Pele = typeof import("pele/lazy");

export type MountMermaid = (
  container: HTMLElement,
  on: Pick<MountOptions, "onRender" | "onError">,
) => { destroy: () => void };

let pele: Pele | null = null;
const loadedTypes = new Set<DiagramType>();
let mathResolver: MathResolver | null | undefined;

const usesMath = (source: string) => source.includes("$$");

function diagramType(loaded: Pele, source: string): DiagramType | null {
  try {
    return loaded.detectType(source);
  } catch {
    // Mounting it reports the same problem.
    return null;
  }
}

/** Draws `source` when everything it needs has loaded, or null. */
export function readyMermaid(source: string): MountMermaid | null {
  const loaded = pele;
  if (loaded === null) return null;
  const type = diagramType(loaded, source);
  if (type !== null && !loadedTypes.has(type)) return null;
  const math = usesMath(source) ? mathResolver : null;
  if (math === undefined) return null;
  return (container, on) =>
    loaded.mount(container, source, {
      links: false,
      images: false,
      zoom: false,
      autoDirection: false,
      ...(math === null ? { sanitize: sanitizeDiagram } : { math, sanitize: sanitizeMathDiagram }),
      ...on,
    });
}

/** Loads what draws `source`; each diagram type is its own chunk. Rejects when a chunk doesn't load. */
export async function loadMermaid(source: string): Promise<void> {
  const math = usesMath(source) ? loadMath() : null;
  const loaded = await import("pele/lazy");
  const type = diagramType(loaded, source);
  if (type !== null) {
    await loaded.load(type);
    loadedTypes.add(type);
  }
  if (math !== null) mathResolver = await math;
  pele = loaded;
}

const COLOR_VARIABLES = [
  "--pele-bg",
  "--pele-fg",
  "--pele-muted",
  "--pele-line",
  "--pele-surface",
  "--pele-surface-alt",
  "--pele-border",
  "--pele-accent",
  "--pele-critical",
  ...Array.from({ length: 8 }, (_, index) => `--pele-series-${index + 1}`),
];

/** The drawn diagram as an image of its own, which can't inherit the page's colours. */
export function diagramImage(svg: SVGSVGElement): Blob {
  const element = svg.cloneNode(true) as SVGSVGElement;
  const computed = getComputedStyle(svg);
  for (const name of COLOR_VARIABLES) {
    const value = computed.getPropertyValue(name).trim();
    if (value) element.style.setProperty(name, value);
  }
  element.style.maxWidth = "none";
  element.style.backgroundColor = getComputedStyle(document.body).backgroundColor;
  return new Blob([new XMLSerializer().serializeToString(element)], { type: "image/svg+xml" });
}
