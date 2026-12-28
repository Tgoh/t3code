// Follows apps/web/src/components/settings/themeInspector.ts.
import {
  APP_THEME_VARIABLES,
  THEME_COLOR_ROLES,
  type ThemeColorRole,
} from "@t3tools/shared/themePalettes";

type IPaintKind = "background" | "border" | "foreground";
type IPaints = Record<IPaintKind, string>;

/** An element, and the theme color it's painted with. */
export interface IInspection {
  Element: Element;
  Role: ThemeColorRole;
}

/** Marks what belongs to the theme editor, which neither the inspector nor the spotlight covers. */
export const EDITOR_SELECTOR = "[data-theme-editor-panel]";

const PAINT_KINDS: readonly IPaintKind[] = ["background", "border", "foreground"];
const MATCH_ATTRIBUTE = "data-theme-inspector-match";
const PROBE_ATTRIBUTE = "data-theme-token-probe";
const PROBE_COLOR = "#01fea7";
const OTHER_PROBE_COLOR = "#fe01a7";
export const SPOTLIGHT_ID = "theme-inspector-spotlight";
const MASK_ID = "theme-inspector-spotlight-mask";
const GLOW_ID = "theme-inspector-spotlight-glow";
const HOVER_ID = "theme-inspector-hover";
const SVG = "http://www.w3.org/2000/svg";

const UTILITY_ROLES: Partial<Record<string, ThemeColorRole>> = {
  background: "canvas",
  foreground: "text",
  card: "surface",
  "card-foreground": "text",
  popover: "surfaceOverlay",
  "popover-foreground": "text",
  "surface-raised": "surfaceRaised",
  code: "codeBackground",
  primary: "messageAction",
  "primary-foreground": "messageActionForeground",
  secondary: "secondary",
  "secondary-foreground": "secondaryForeground",
  muted: "muted",
  "muted-foreground": "mutedForeground",
  placeholder: "placeholder",
  "secondary-label": "secondaryLabel",
  "icon-muted": "iconMuted",
  accent: "accentSurface",
  "accent-foreground": "accentSurfaceForeground",
  destructive: "error",
  "destructive-foreground": "errorForeground",
  error: "error",
  "error-foreground": "errorForeground",
  "error-surface": "errorSurface",
  warning: "warning",
  "warning-foreground": "warningForeground",
  "warning-surface": "warningSurface",
  update: "update",
  "update-foreground": "updateForeground",
  "update-surface": "updateSurface",
  message: "messageSurface",
  "message-foreground": "messageForeground",
  "message-action": "messageAction",
  "message-action-foreground": "messageActionForeground",
  "message-action-hover": "messageActionHover",
  sidebar: "sidebar",
  "sidebar-foreground": "sidebarForeground",
  "sidebar-muted-foreground": "sidebarMutedForeground",
  "sidebar-control-surface": "sidebarControlSurface",
  "sidebar-row-hover": "sidebarRowHover",
  "sidebar-row-active": "sidebarRowActive",
  "sidebar-row-selected": "sidebarRowSelected",
  "sidebar-border": "sidebarBorder",
  border: "border",
  input: "input",
  ring: "focus",
};

const UTILITY_PREFIXES: Record<IPaintKind, readonly string[]> = {
  background: ["bg-"],
  border: ["border-", "outline-", "ring-"],
  foreground: ["text-", "caret-", "fill-", "stroke-"],
};

function clearMatches() {
  for (const element of document.querySelectorAll(`[${MATCH_ATTRIBUTE}]`))
    element.removeAttribute(MATCH_ATTRIBUTE);
}

export function clearSpotlight() {
  clearMatches();
  document.getElementById(SPOTLIGHT_ID)?.remove();
}

export function clearHover() {
  document.getElementById(HOVER_ID)?.remove();
}

interface IOutline {
  X: number;
  Y: number;
  Width: number;
  Height: number;
  Radius: number;
}

function outlineOf(element: Element): IOutline | null {
  const bounds = element.getBoundingClientRect();
  const shown =
    bounds.width > 0 &&
    bounds.height > 0 &&
    bounds.right >= 0 &&
    bounds.bottom >= 0 &&
    bounds.left <= window.innerWidth &&
    bounds.top <= window.innerHeight;
  if (!shown) return null;
  const padding = 5;
  const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
  return {
    X: bounds.left - padding,
    Y: bounds.top - padding,
    Width: bounds.width + padding * 2,
    Height: bounds.height + padding * 2,
    Radius: Math.min(18, Math.max(7, radius + padding)),
  };
}

export function showHover(inspection: IInspection, label: string) {
  const outline = outlineOf(inspection.Element);
  if (outline === null) return clearHover();
  let hover = document.getElementById(HOVER_ID);
  if (hover === null) {
    hover = document.createElement("div");
    hover.id = HOVER_ID;
    hover.setAttribute("aria-hidden", "true");
    hover.append(document.createElement("span"));
    document.body.append(hover);
  }
  Object.assign(hover.style, {
    left: `${outline.X}px`,
    top: `${outline.Y}px`,
    width: `${outline.Width}px`,
    height: `${outline.Height}px`,
    borderRadius: `${outline.Radius}px`,
  });
  hover.dataset.placement = outline.Y < 32 ? "below" : "above";
  hover.firstElementChild!.textContent = label;
}

function svg<K extends keyof SVGElementTagNameMap>(
  name: K,
  attributes: Record<string, string | number>,
  ...children: Element[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  element.append(...children);
  return element;
}

/** Dims the page but for the elements marked as matches. */
export function drawSpotlight() {
  const outlines = new Map<string, IOutline>();
  for (const element of document.querySelectorAll(`[${MATCH_ATTRIBUTE}]`)) {
    const outline = outlineOf(element);
    if (outline === null) continue;
    const { X, Y, Width, Height } = outline;
    outlines.set([X, Y, Width, Height].map(Math.round).join(":"), outline);
  }
  let spotlight = document.getElementById(SPOTLIGHT_ID);
  if (outlines.size === 0) {
    spotlight?.remove();
    return;
  }
  if (spotlight === null) {
    const drawn = svg("svg", { id: SPOTLIGHT_ID, "aria-hidden": "true", focusable: "false" });
    document.body.append(drawn);
    spotlight = document.getElementById(SPOTLIGHT_ID)!;
  }
  const page = { width: window.innerWidth, height: window.innerHeight };
  spotlight.setAttribute("viewBox", `0 0 ${page.width} ${page.height}`);
  const rects = (attributes: Record<string, string>) =>
    [...outlines.values()].map((outline) =>
      svg("rect", {
        x: outline.X,
        y: outline.Y,
        width: outline.Width,
        height: outline.Height,
        rx: outline.Radius,
        ...attributes,
      }),
    );
  spotlight.replaceChildren(
    svg(
      "defs",
      {},
      svg(
        "mask",
        { id: MASK_ID, maskUnits: "userSpaceOnUse" },
        svg("rect", { ...page, fill: "white" }),
        ...rects({ fill: "black" }),
      ),
      svg(
        "filter",
        { id: GLOW_ID, x: "-50%", y: "-50%", width: "200%", height: "200%" },
        svg("feGaussianBlur", { stdDeviation: 5, result: "blur" }),
        svg(
          "feMerge",
          {},
          svg("feMergeNode", { in: "blur" }),
          svg("feMergeNode", { in: "SourceGraphic" }),
        ),
      ),
    ),
    svg("rect", {
      ...page,
      class: "theme-inspector-spotlight-dimmer",
      mask: `url(#${MASK_ID})`,
    }),
    svg("g", {}, ...rects({ class: "theme-inspector-spotlight-glow", filter: `url(#${GLOW_ID})` })),
  );
}

function showsText(element: Element): boolean {
  if (element.matches("input, textarea, select, option")) return true;
  return [...element.childNodes].some(
    (node) => node.nodeType === Node.TEXT_NODE && Boolean(node.textContent?.trim()),
  );
}

/** Everything the element paints a color with, or null if it isn't visible. */
function paintsOf(element: Element, underPointer = false): IPaints | null {
  const style = getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0)
    return null;
  const border = (["Top", "Right", "Bottom", "Left"] as const)
    .filter(
      (side) =>
        style[`border${side}Style`] !== "none" &&
        Number.parseFloat(style[`border${side}Width`]) > 0,
    )
    .map((side) => style[`border${side}Color`]);
  if (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0)
    border.push(style.outlineColor);
  if (style.borderImageSource !== "none") border.push(style.borderImageSource);
  if (style.boxShadow !== "none") border.push(style.boxShadow);

  const foreground: string[] = [];
  if (underPointer || showsText(element)) foreground.push(style.color);
  if (element instanceof SVGElement) foreground.push(style.fill, style.stroke);
  if (element.matches("input, textarea")) foreground.push(style.caretColor);
  if (style.textDecorationLine !== "none") foreground.push(style.textDecorationColor);
  if (style.textShadow !== "none") foreground.push(style.textShadow);
  return {
    background: `${style.backgroundColor}\n${style.backgroundImage}`,
    border: border.join("\n"),
    foreground: foreground.join("\n"),
  };
}

const changedKinds = (before: IPaints, after: IPaints) =>
  PAINT_KINDS.filter((kind) => before[kind] !== after[kind]);

/** Holds transitions off while colors are swapped and read back, which happens between frames. */
function probing<T>(run: () => T): T {
  const root = document.documentElement;
  root.setAttribute(PROBE_ATTRIBUTE, "");
  try {
    return run();
  } finally {
    // Reading a style applies the restored colors before transitions come back.
    void getComputedStyle(root).color;
    root.removeAttribute(PROBE_ATTRIBUTE);
  }
}

/** Runs `read` with the roles' colors swapped for one no theme uses. */
function withProbe<T>(
  roles: readonly ThemeColorRole[],
  color: string | undefined,
  read: () => T,
): T {
  const { style } = document.documentElement;
  const held = roles.map((role) => {
    const variable = APP_THEME_VARIABLES[role];
    const value = style.getPropertyValue(variable);
    const priority = style.getPropertyPriority(variable);
    const probe =
      color ?? (value.trim().toLowerCase() === PROBE_COLOR ? OTHER_PROBE_COLOR : PROBE_COLOR);
    style.setProperty(variable, probe, "important");
    return { variable, value, priority };
  });
  try {
    return read();
  } finally {
    for (const { variable, value, priority } of held) {
      if (value) style.setProperty(variable, value, priority);
      else style.removeProperty(variable);
    }
  }
}

// One leading dark:, light:, focus-visible:, data-* or aria-* variant, optionally not-.
const VARIANT_PREFIX =
  /^(not-)?(dark|light|focus-visible|(?:data|aria)-(?:([\w-]+)|\[([\w-]+)(?:=([\w-]+))?\])):/;
// Ring and outline colors paint nothing without a non-zero width utility beside them.
const PAINT_WIDTH = /^(ring|outline)(?:-[1-9]\d*|-\[\d[^\]]*\])?$/;
// Palette, keyword and arbitrary colors; widths, sides and clips (ring-2, border-l, bg-clip-*) aren't.
const OTHER_COLOR =
  /^(?:transparent|current|inherit|black|white|[a-z]+-\d{2,3}|\[(?!(?:calc|clamp|min|max|url)\()[^\d\]][^\]]*\]|\(--.*\))(?:\/.*)?$/;

const utilityRole = (value: string) => UTILITY_ROLES[value.split("/", 1)[0] ?? ""];

function isColorUtility(className: string, prefix: string): boolean {
  if (!className.startsWith(prefix)) return false;
  const value = className.slice(prefix.length);
  return utilityRole(value) !== undefined || OTHER_COLOR.test(value);
}

function activeVariants(element: Element): string[] {
  const isDark = element.closest('[data-theme="dark"]') !== null;
  const isActive = (variant: string, attribute: string, value: string | undefined) => {
    if (variant === "dark" || variant === "light") return (variant === "dark") === isDark;
    if (variant === "focus-visible") return element.matches(":focus-visible");
    const isAria = variant.startsWith("aria-");
    const held = element.getAttribute(`${isAria ? "aria" : "data"}-${attribute}`);
    // Tailwind's bare aria-foo: means [aria-foo="true"]; bare data-foo: only needs the attribute.
    if (isAria && !variant.includes("[")) return held === "true";
    return held !== null && (value === undefined || held === value);
  };
  return [...element.classList].flatMap((className) => {
    let utility = className;
    let active = true;
    for (let match; (match = VARIANT_PREFIX.exec(utility));) {
      const [prefix, negated, variant = "", bare, attribute, value] = match;
      utility = utility.slice(prefix.length);
      active &&= (negated !== undefined) !== isActive(variant, bare ?? attribute ?? "", value);
    }
    // Any variant left (hover:, in-data-*:, [&...]:) is one that can't be judged here.
    return active && utility !== className && !utility.includes(":") ? [utility] : [];
  });
}

/** The color an element's classes name, or "unknown" when only its painted style can tell. */
function roleFromClasses(element: Element): ThemeColorRole | "unknown" | null {
  const base = [...element.classList].filter((className) => !className.includes(":"));
  const variants = activeVariants(element);
  const widths = new Set(
    [...variants, ...base].map((className) => PAINT_WIDTH.exec(className)?.[1]),
  );
  for (const prefix of PAINT_KINDS.flatMap((kind) => UTILITY_PREFIXES[kind])) {
    const utility = prefix.slice(0, -1);
    if ((utility === "ring" || utility === "outline") && !widths.has(utility)) continue;
    // Variant colors beat base ones; within a tier CSS order decides, so a disagreement is unknown.
    const ofVariants = variants.filter((className) => isColorUtility(className, prefix));
    const roles = new Set<ThemeColorRole | undefined>();
    for (const className of ofVariants.length > 0 ? ofVariants : base) {
      if (!isColorUtility(className, prefix)) continue;
      const value = className.slice(prefix.length);
      const end = value.startsWith("[") ? value.indexOf("]") : 0;
      if (value.startsWith("(") || value.slice(0, end).includes("var(--")) return "unknown";
      roles.add(utilityRole(value));
    }
    if (roles.size > 1) return "unknown";
    const [role] = roles;
    if (role) return role;
  }
  return null;
}

/** The element and those around it, the innermost first. */
function around(element: Element): Element[] {
  const held: Element[] = [];
  for (
    let next: Element | null = element;
    next !== null && next !== document.documentElement;
    next = next.parentElement
  )
    held.push(next);
  return held;
}

/** The color of the element or the nearest around it, where its classes tell. */
export function inspectClasses(element: Element): IInspection | null {
  if (element.closest(EDITOR_SELECTOR)) return null;
  for (const candidate of around(element)) {
    const role = roleFromClasses(candidate);
    if (role === "unknown") return null;
    if (role !== null) return { Element: candidate, Role: role };
  }
  return null;
}

/** Marks and spotlights everything painted with the roles' colors, and answers how many. */
export function spotlightRoles(roles: readonly ThemeColorRole[]): number {
  clearMatches();
  const candidates = [document.body, ...document.body.querySelectorAll("*")].filter(
    (element) => !element.closest(`${EDITOR_SELECTOR}, #${SPOTLIGHT_ID}, #${HOVER_ID}`),
  );
  const matches = probing(() => {
    const before = new Map<Element, IPaints>();
    for (const element of candidates) {
      const paints = paintsOf(element);
      if (paints) before.set(element, paints);
    }
    return withProbe(roles, undefined, () =>
      [...before].flatMap(([element, held]) => {
        const after = paintsOf(element);
        return after && changedKinds(held, after).length > 0 ? [element] : [];
      }),
    );
  });
  const marked = new Set(
    matches.map((element) =>
      element instanceof SVGElement ? (element.closest("svg") ?? element) : element,
    ),
  );
  for (const element of marked) element.setAttribute(MATCH_ATTRIBUTE, "");
  drawSpotlight();
  return marked.size;
}

/** The color of the element or the nearest around it, by swapping colors where classes don't tell. */
export function inspectElement(element: Element): IInspection | null {
  if (element.closest(EDITOR_SELECTOR)) return null;
  const byClasses = inspectClasses(element);
  if (byClasses) return byClasses;
  return probing(() => {
    const before = around(element).flatMap((candidate) => {
      const paints = paintsOf(candidate, true);
      return paints ? [{ Element: candidate, Paints: paints }] : [];
    });
    const find = (color?: string) =>
      withProbe(THEME_COLOR_ROLES, color, () => {
        for (const [index, held] of before.entries()) {
          const after = paintsOf(held.Element, true);
          const kind = after && changedKinds(held.Paints, after)[0];
          if (kind)
            return {
              ...held,
              Kind: kind,
              Rank: index * PAINT_KINDS.length + PAINT_KINDS.indexOf(kind),
            };
        }
        return null;
      });
    // A paint already in the first probe color only shows up under the other.
    const first = find();
    const second = first?.Rank === 0 ? null : find(OTHER_PROBE_COLOR);
    const match = !first || (second && second.Rank < first.Rank) ? second : first;
    if (!match) return null;
    const changes = (roles: readonly ThemeColorRole[], color?: string) =>
      withProbe(roles, color, () => {
        const after = paintsOf(match.Element, true);
        return after !== null && after[match.Kind] !== match.Paints[match.Kind];
      });
    let low = 0;
    let high: number = THEME_COLOR_ROLES.length;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      const half = THEME_COLOR_ROLES.slice(low, middle);
      if (changes(half) || changes(half, OTHER_PROBE_COLOR)) high = middle;
      else low = middle;
    }
    const role = THEME_COLOR_ROLES[low];
    return role ? { Element: match.Element, Role: role } : null;
  });
}
