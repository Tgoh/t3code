// Follows syntaxThemeName and resolveDiffThemeName in apps/web/src/lib/diffRendering.ts.
import type { ThemeSyntax } from "@t3tools/shared/themePalettes";

import type { IColorScheme } from "./colorScheme";

/** What code is colored in: a scheme's standard colors, or the name of a theme's own. */
export type ICodeTheme = IColorScheme | `t3-syntax-${IColorScheme}-${number}`;

interface IThemeCode {
  Name: Exclude<ICodeTheme, IColorScheme>;
  Scheme: IColorScheme;
  Syntax: ThemeSyntax;
}

const byContent = new Map<string, IThemeCode>();
const byName = new Map<string, IThemeCode>();

/** Highlighters cache by name, so equal colors always share one and changed ones never do. */
export function codeThemeFor(scheme: IColorScheme, syntax: ThemeSyntax | null): ICodeTheme {
  if (syntax === null) return scheme;
  const content = `${scheme}:${JSON.stringify(syntax)}`;
  let held = byContent.get(content);
  if (held === undefined) {
    held = {
      Name: `t3-syntax-${scheme}-${byContent.size + 1}`,
      Scheme: scheme,
      Syntax: JSON.parse(JSON.stringify(syntax)) as ThemeSyntax,
    };
    byContent.set(content, held);
    byName.set(held.Name, held);
  }
  return held.Name;
}

export const themeSyntax = (theme: ICodeTheme): ThemeSyntax | null =>
  byName.get(theme)?.Syntax ?? null;

export const codeScheme = (theme: ICodeTheme): IColorScheme =>
  theme === "light" || theme === "dark" ? theme : (byName.get(theme)?.Scheme ?? "light");
