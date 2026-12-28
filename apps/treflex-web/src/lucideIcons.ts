// Follows apps/web/src/lib/lucideIconByName.ts.
import { searchIconNames } from "@t3tools/client-runtime/icon-search";
import type { IconNode } from "lucide";
import { createSignal } from "solid-js";

type ILucideIcons = Record<string, IconNode | undefined>;

const [icons, setIcons] = createSignal<ILucideIcons>();
let loading: Promise<void> | undefined;

/** Loads every icon as one chunk, the first time something needs an icon by its name. */
function loadIcons() {
  loading ??= import("lucide/dist/esm/lucide/src/iconsAndAliases.js").then((module) => {
    setIcons(() => module as unknown as ILucideIcons);
  });
}

const pascal = (name: string) =>
  name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

const kebab = (name: string) =>
  (name.match(/[A-Z][a-z]*|[0-9]+[a-z]*/g) ?? []).join("-").toLowerCase();

/** The icon's drawing, once the set has loaded. */
export function lucideIcon(name: string): IconNode | undefined {
  loadIcons();
  return icons()?.[pascal(name)];
}

/** The icons whose names match, each once: null for an empty query. */
export function searchLucideIcons(query: string): readonly string[] | null {
  loadIcons();
  const held = icons() ?? {};
  const found = searchIconNames(Object.keys(held).map(kebab), query);
  if (found === undefined) return null;
  // An alias exports the same drawing as the icon it stands for.
  const drawn = new Set<IconNode | undefined>();
  return found.filter((name) => {
    const node = held[pascal(name)];
    if (drawn.has(node)) return false;
    drawn.add(node);
    return true;
  });
}
