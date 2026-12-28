import { createFileTreeIconResolver, getBuiltInSpriteSheet } from "@pierre/trees";
import { T3_FILE_ICON_SPRITE, T3_PIERRE_ICONS } from "@t3tools/shared/fileTreeIcons";

// Follows apps/web/src/pierre-icons.ts and apps/web/src/components/chat/PierreEntryIcon.tsx.

const SPRITE_ID = "t3code-pierre-file-icon-sprite";

const resolver = createFileTreeIconResolver(T3_PIERRE_ICONS);

const ICON_COLORS: Record<string, readonly [light: string, dark: string]> = {
  astro: ["#a631be", "#d568ea"],
  babel: ["#d5a910", "#ffd452"],
  bash: ["#199f43", "#5ecc71"],
  biome: ["#1a85d4", "#69b1ff"],
  bootstrap: ["#693acf", "#9d6afb"],
  browserslist: ["#d5a910", "#ffd452"],
  bun: ["#594c5b", "#79697b"],
  c: ["#1a85d4", "#69b1ff"],
  claude: ["#d47628", "#ffa359"],
  cpp: ["#1a85d4", "#69b1ff"],
  css: ["#693acf", "#9d6afb"],
  database: ["#a631be", "#d568ea"],
  default: ["#84848a", "#adadb1"],
  docker: ["#1a85d4", "#69b1ff"],
  eslint: ["#693acf", "#9d6afb"],
  git: ["#ff8c5b", "#d5512f"],
  go: ["#1ca1c7", "#68cdf2"],
  graphql: ["#d32a61", "#ff678d"],
  html: ["#d47628", "#ffa359"],
  image: ["#d32a61", "#ff678d"],
  javascript: ["#d5a910", "#ffd452"],
  json: ["#d47628", "#ffa359"],
  markdown: ["#199f43", "#5ecc71"],
  mcp: ["#17a5af", "#64d1db"],
  nextjs: ["#84848a", "#adadb1"],
  npm: ["#d52c36", "#ff6762"],
  oxc: ["#1ca1c7", "#68cdf2"],
  postcss: ["#d52c36", "#ff6762"],
  prettier: ["#17a5af", "#64d1db"],
  python: ["#1a85d4", "#69b1ff"],
  react: ["#1ca1c7", "#68cdf2"],
  ruby: ["#d52c36", "#ff6762"],
  rust: ["#d47628", "#ffa359"],
  sass: ["#d32a61", "#ff678d"],
  stylelint: ["#84848a", "#adadb1"],
  svelte: ["#d52c36", "#ff6762"],
  svg: ["#d47628", "#ffa359"],
  svgo: ["#199f43", "#5ecc71"],
  swift: ["#d47628", "#ffa359"],
  table: ["#17a5af", "#64d1db"],
  tailwind: ["#1ca1c7", "#68cdf2"],
  terraform: ["#693acf", "#9d6afb"],
  text: ["#84848a", "#adadb1"],
  typescript: ["#1a85d4", "#69b1ff"],
  vite: ["#a631be", "#d568ea"],
  vscode: ["#1a85d4", "#69b1ff"],
  vue: ["#199f43", "#5ecc71"],
  wasm: ["#693acf", "#9d6afb"],
  webpack: ["#1a85d4", "#69b1ff"],
  yml: ["#d52c36", "#ff6762"],
  zig: ["#d47628", "#ffa359"],
  zip: ["#d47628", "#ffa359"],
};

const LANGUAGE_EXTENSION_ALIASES: Record<string, string> = {
  bash: "sh",
  csharp: "cs",
  elixir: "ex",
  haskell: "hs",
  javascript: "js",
  kotlin: "kt",
  markdown: "md",
  plaintext: "txt",
  powershell: "ps1",
  python: "py",
  ruby: "rb",
  rust: "rs",
  shell: "sh",
  shellscript: "sh",
  typescript: "ts",
  yaml: "yml",
};

const LANGUAGE_FILE_NAMES: Record<string, string> = { dockerfile: "Dockerfile" };

export interface IFileIcon {
  Name: string;
  Light: string;
  Dark: string;
}

function resolveIcon(path: string) {
  const icon = resolver.resolveIcon("file-tree-icon-file", path);
  // @pierre/trees reads extensions from plain objects, so `a.constructor` finds Object's own.
  const token: unknown = icon.token;
  return token === undefined || typeof token === "string"
    ? icon
    : resolver.resolveIcon("file-tree-icon-file", "file");
}

export function fileIconFor(path: string): IFileIcon {
  const icon = resolveIcon(path);
  const token =
    icon.name === "file-tree-builtin-image" && icon.token === undefined
      ? "image"
      : (icon.token ?? "default");
  const [light, dark] = ICON_COLORS[token] ?? ICON_COLORS.default!;
  return { Name: icon.name, Light: light, Dark: dark };
}

export function languageFileName(languageId: string): string {
  const normalized = languageId.toLowerCase();
  return (
    LANGUAGE_FILE_NAMES[normalized] ??
    `file.${LANGUAGE_EXTENSION_ALIASES[normalized] ?? normalized}`
  );
}

export function hasSpecificIcon(fileName: string): boolean {
  return resolveIcon(fileName).token !== "default";
}

// Every icon references this one shared sprite.
export function ensureFileIconSprite(): void {
  if (document.getElementById(SPRITE_ID)) return;
  const container = document.createElement("div");
  container.id = SPRITE_ID;
  container.setAttribute("aria-hidden", "true");
  container.style.cssText =
    "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
  container.innerHTML = `${getBuiltInSpriteSheet("complete")}${T3_FILE_ICON_SPRITE}`;
  document.body.prepend(container);
}
