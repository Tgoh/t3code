export interface ITerminalFont {
  /** What the setting holds: comma-separated families, or empty for the default. */
  Family: string;
  Size: number;
}

// Follows quoteFontFamilyName and appearanceFontStack in apps/web/src/appearanceFonts.ts.
function quoteFamily(name: string): string {
  const bare = name.trim();
  if (bare === "" || /^(['"]).*\1$/.test(bare) || /^[a-zA-Z][a-zA-Z0-9-]*$/.test(bare)) return bare;
  return `"${bare.replaceAll('"', "")}"`;
}

export function fontStack(families: string, fallback: string): string {
  return [...families.split(",").map(quoteFamily), fallback]
    .filter((family) => family !== "")
    .join(", ");
}
