import "@t3tools/client-runtime/highlighting-extensions";
import {
  type DiffsHighlighter,
  type DiffsStreamTokenizer,
  type DiffsTheme,
  getResolvedOrResolveTheme,
  getSharedHighlighter,
  hastToHtml,
  registerCustomTheme,
  setCustomExtension,
  type SupportedLanguages,
} from "@pierre/diffs";
import { getFiletypeFromFileName } from "@pierre/diffs/utils/getFiletypeFromFileName";

import { codeScheme, type ICodeTheme, themeSyntax } from "./codeThemes";
import { createIncrementalHighlightedDocument, highlightCodeToHast } from "./stockFiles";

// Follows apps/web/src/lib/syntaxHighlighting.ts, readableSyntaxTheme.ts and diffRendering.ts
// (DIFF_THEME_NAMES, resolveDiffThemeName), and UncachedShikiCodeBlock in
// apps/web/src/components/chat/MarkdownCodeBlock.tsx.

const READABLE_LIGHT_THEME_NAME = "t3-light";
const THEME_NAMES = { light: READABLE_LIGHT_THEME_NAME, dark: "pierre-dark" } as const;

setCustomExtension("luau", "lua");
setCustomExtension("xsl", "xml");
setCustomExtension("xslt", "xml");

const MIN_CONTRAST = 4.5;
// The darkest light code surface stock draws syntax on, rounded down for margin.
const DARKEST_SURFACE_LUMINANCE = 0.69;
const FURTHER_COLORS = new Set(["#1ca1c7", "#636363", "#1a85d4"]);
const FURTHER_MIN_CONTRAST = 6;

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function contrastOnLightCode(rgb: readonly [number, number, number]): number {
  const [r, g, b] = rgb.map(channelLuminance) as [number, number, number];
  return (DARKEST_SURFACE_LUMINANCE + 0.05) / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

function readableSyntaxColor(color: string): string {
  const minContrast = FURTHER_COLORS.has(color.toLowerCase()) ? FURTHER_MIN_CONTRAST : MIN_CONTRAST;
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!match) return color;
  let rgb = [0, 2, 4].map((start) => Number.parseInt(match[1]!.slice(start, start + 2), 16)) as [
    number,
    number,
    number,
  ];
  if (contrastOnLightCode(rgb) >= minContrast) return color;
  while (contrastOnLightCode(rgb) < minContrast) {
    rgb = rgb.map((channel) => Math.floor(channel * 0.96)) as [number, number, number];
  }
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}${match[2] ?? ""}`;
}

type ZedTheme = NonNullable<DiffsTheme["zed"]>;

function withReadableSyntax(theme: ZedTheme): ZedTheme {
  const syntax = Object.fromEntries(
    Object.entries(theme.style.syntax ?? {}).map(([scope, style]) => [
      scope,
      typeof style === "string"
        ? readableSyntaxColor(style)
        : style.color
          ? { ...style, color: readableSyntaxColor(style.color) }
          : style,
    ]),
  );
  return { ...theme, name: READABLE_LIGHT_THEME_NAME, style: { ...theme.style, syntax } };
}

registerCustomTheme(
  READABLE_LIGHT_THEME_NAME,
  async () => {
    const base = await getResolvedOrResolveTheme("pierre-light", "highlights");
    if (!base.zed) throw new Error("pierre-light has no Highlights palette");
    return withReadableSyntax(base.zed);
  },
  "zed",
);

const registered = new Set<string>();

/** The name Pierre knows a code theme by. */
export function codeThemeName(theme: ICodeTheme): string {
  if (theme === "light" || theme === "dark") return THEME_NAMES[theme];
  const syntax = themeSyntax(theme);
  const standard = THEME_NAMES[codeScheme(theme)];
  if (syntax === null) return standard;
  if (registered.has(theme)) return theme;
  registered.add(theme);
  registerCustomTheme(
    theme,
    async () => {
      const base = await getResolvedOrResolveTheme(standard, "highlights");
      if (!base.zed) throw new Error(`${standard} has no Highlights palette`);
      const foreground = syntax.foreground?.color;
      return {
        ...base.zed,
        name: theme,
        style: {
          ...base.zed.style,
          ...(foreground ? { "editor.foreground": foreground } : {}),
          syntax,
        },
      };
    },
    "zed",
  );
  return theme;
}

const highlighters = new Map<string, Promise<DiffsHighlighter>>();

function highlighterFor(language: string, theme: ICodeTheme): Promise<DiffsHighlighter> {
  const name = codeThemeName(theme);
  const key = `${name} ${language}`;
  const held = highlighters.get(key);
  if (held) return held;
  const loading = getSharedHighlighter({
    themes: [...new Set([...Object.values(THEME_NAMES), name])],
    langs: [language as SupportedLanguages],
    // Highlights' WASM lexers are much faster than Shiki's regex engine and never backtrack.
    preferredHighlighter: "highlights",
  }).catch((error: unknown) => {
    if (language === "text") {
      highlighters.delete(key);
      throw error;
    }
    return highlighterFor("text", theme);
  });
  highlighters.set(key, loading);
  return loading;
}

/** A stream tokenizer for the file at `path`, or null when it has no syntax to highlight. */
export async function createFileTokenizer(
  path: string,
  theme: ICodeTheme,
): Promise<DiffsStreamTokenizer | null> {
  const language = getFiletypeFromFileName(path);
  if (language === "text") return null;
  const highlighter = await highlighterFor(language, theme);
  return highlighter.createStreamTokenizer({
    lang: language,
    theme: codeThemeName(theme),
    tokenizeMaxLineLength: 1_000,
  });
}

/** The colored tokens of each line. */
export async function highlightToTokens(code: string, language: string, theme: ICodeTheme) {
  const highlighter = await highlighterFor(language, theme);
  return highlighter.codeToTokens(code, { lang: language, theme: codeThemeName(theme) }).tokens;
}

/** The colored tokens of one line of the file at `path`, or null when it has no syntax. */
export async function highlightLine(path: string, line: string, theme: ICodeTheme) {
  const language = getFiletypeFromFileName(path);
  if (language === "text") return null;
  return (await highlightToTokens(line, language, theme))[0] ?? null;
}

/** Highlights code still being written into an element, touching only the lines that changed. */
export interface IStreamedHighlight {
  Draw: (code: string) => void;
  Dispose: () => void;
}

// Follows UncachedShikiCodeBlock, as above, and HighlightedCodeLines.tsx beside it.
export async function streamHighlight(
  container: HTMLElement,
  language: string,
  codeTheme: ICodeTheme,
): Promise<IStreamedHighlight> {
  const highlighter = await highlighterFor(language, codeTheme);
  const theme = codeThemeName(codeTheme);
  const read = createIncrementalHighlightedDocument(highlighter, language, theme);
  const documentOf = (code: string) => {
    try {
      return read(code);
    } catch {
      return highlightCodeToHast(highlighter, code, "text", theme);
    }
  };
  type Pre = Extract<ReturnType<typeof read>["children"][number], { tagName: string }>;
  let element: Element | null = null;
  let drawn: Pre["children"] = [];
  return {
    Draw: (code) => {
      const pre = documentOf(code).children[0];
      const body = pre?.type === "element" ? pre.children[0] : undefined;
      if (pre?.type !== "element" || body?.type !== "element") return;
      if (element === null) {
        container.innerHTML = hastToHtml([{ ...pre, children: [{ ...body, children: [] }] }]);
        element = container.querySelector("code")!;
      }
      const places = element.childNodes;
      for (const [index, node] of body.children.entries()) {
        if (node === drawn[index]) continue;
        const place = places[index];
        if (node.type === "text") {
          if (place === undefined) element.append(node.value);
        } else if (node.type !== "element") continue;
        else if (place instanceof Element) place.innerHTML = hastToHtml(node.children);
        else element.insertAdjacentHTML("beforeend", hastToHtml([node]));
      }
      while (places.length > body.children.length) element.lastChild!.remove();
      drawn = body.children;
    },
    Dispose: () => read.dispose(),
  };
}

export async function highlightToHtml(
  code: string,
  language: string,
  codeTheme: ICodeTheme,
): Promise<string> {
  const highlighter = await highlighterFor(language, codeTheme);
  const theme = codeThemeName(codeTheme);
  try {
    return highlighter.codeToHtml(code, { lang: language, theme });
  } catch {
    return highlighter.codeToHtml(code, { lang: "text", theme });
  }
}
