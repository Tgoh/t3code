// Follows ThemePreviewCircles.tsx and ThemeWireframe.tsx in apps/web/src/components/settings.
import { getThemeColorsForMode, getThemeModes } from "@t3tools/shared/themeFile";
import type { ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";
import {
  STANDARD_THEME_PREVIEW_COLORS,
  THEME_PREVIEW_RENDER_SPECS,
} from "@t3tools/shared/themePreview";
import { For } from "solid-js";

import type { IColorScheme } from "./colorScheme";

export type IPreviewColors = Pick<
  ThemeColors,
  "sidebar" | "canvas" | "surface" | "accentSurface" | "accent" | "messageSurface" | "messageAction"
>;

export interface IThemePreview {
  Scheme: IColorScheme;
  Colors: IPreviewColors;
}

const OWN_PREVIEWS: readonly IThemePreview[] = [
  {
    Scheme: "light",
    Colors: {
      sidebar: "#fafafa",
      surface: "#ffffff",
      accentSurface: "#f4f4f5",
      messageSurface: "#e4e4e7",
      ...STANDARD_THEME_PREVIEW_COLORS.light,
    },
  },
  {
    Scheme: "dark",
    Colors: {
      sidebar: "#0f0f10",
      surface: "#121212",
      accentSurface: "#27272a",
      messageSurface: "#27272a",
      ...STANDARD_THEME_PREVIEW_COLORS.dark,
    },
  },
];

/** A preview for each scheme a theme has, or this client's own colors for null. */
export const previewsOf = (theme: ThemeDefinition | null): readonly IThemePreview[] =>
  theme === null
    ? OWN_PREVIEWS
    : getThemeModes(theme).map((scheme) => ({
        Scheme: scheme,
        Colors: getThemeColorsForMode(theme, scheme) ?? theme.colors,
      }));

export function previewColors(theme: ThemeDefinition | null, scheme: IColorScheme): IPreviewColors {
  const previews = previewsOf(theme);
  return (previews.find((preview) => preview.Scheme === scheme) ?? previews[0]!).Colors;
}

const at = ([x, y]: readonly [number, number]) => `${x * 100}% ${y * 100}%`;

function circleStyle({ Colors: colors, Scheme: scheme }: IThemePreview) {
  const { accent, action, baseTarget, baseWeight, blurAt56Px, scale } =
    THEME_PREVIEW_RENDER_SPECS[scheme];
  const faded = (color: string, opacity: number) =>
    `color-mix(in oklab, ${color} ${opacity * 100}%, transparent)`;
  return {
    "background-color": `color-mix(in oklab, ${colors.canvas} ${baseWeight * 100}%, ${baseTarget})`,
    "background-image": [
      `radial-gradient(circle at ${at(accent.center)} in oklab, ${colors.accent} 0%, ${faded(colors.accent, accent.middleOpacity)} ${accent.middleOffset * 100}%, transparent ${accent.endOffset * 100}%)`,
      `radial-gradient(circle at ${at(action.center)} in oklab, ${faded(colors.messageAction, action.startOpacity)} 0%, transparent ${action.endOffset * 100}%)`,
    ].join(", "),
    filter: `blur(${blurAt56Px}px)`,
    transform: `scale(${scale})`,
  };
}

const EDGE: Record<IColorScheme, string> = {
  light: "inset 0 0 0 1px rgb(0 0 0 / 0.10), 0 1px 2px rgb(0 0 0 / 0.08)",
  dark: "inset 0 0 0 1px rgb(255 255 255 / 0.14), 0 1px 2px rgb(0 0 0 / 0.18)",
};

export function ThemeCircle(props: { preview: IThemePreview; dot?: boolean }) {
  return (
    <span
      aria-hidden="true"
      class={`relative block shrink-0 overflow-hidden rounded-full ${props.dot === true ? "size-3" : "size-14 border-2 border-background"}`}
      style={{ "box-shadow": EDGE[props.preview.Scheme] }}
    >
      <span class="absolute inset-0 rounded-full" style={circleStyle(props.preview)} />
    </span>
  );
}

const LINE = "rgb(127 127 127 / 0.25)";
const OUTLINE = `inset 0 0 0 1px ${LINE}`;
const HALVES = {
  left: "polygon(0 0, calc(50% - 1px) 0, calc(50% - 1px) 100%, 0 100%)",
  right: "polygon(calc(50% + 1px) 0, 100% 0, 100% 100%, calc(50% + 1px) 100%)",
};

export interface IWireframePane {
  Colors: IPreviewColors;
  Half?: keyof typeof HALVES;
}

function Pane(props: { pane: IWireframePane }) {
  const colors = () => props.pane.Colors;
  const dots = () => ["#34d399", colors().messageAction, "#fbbf24"];
  return (
    <span
      class="absolute inset-0"
      style={props.pane.Half === undefined ? {} : { "clip-path": HALVES[props.pane.Half] }}
    >
      <span class="absolute inset-0" style={{ "background-color": colors().canvas }} />
      <span
        class="absolute inset-y-0 left-0 w-[22%]"
        style={{ "background-color": colors().sidebar, "box-shadow": `inset -1px 0 0 ${LINE}` }}
      />
      <span
        class="absolute top-[8%] left-[3%] h-[8%] w-[16%] rounded-md"
        style={{ "background-color": colors().surface, "box-shadow": OUTLINE }}
      />
      <span
        class="absolute top-[22%] left-[3%] h-[7%] w-[16%] rounded-md"
        style={{ "background-color": colors().accentSurface }}
      />
      <span
        class="absolute top-[32%] left-[3%] h-[7%] w-[16%] rounded-md opacity-70"
        style={{ "background-color": colors().messageSurface }}
      />
      <span
        class="absolute top-[42%] left-[3%] h-[7%] w-[16%] rounded-md opacity-50"
        style={{ "background-color": colors().messageSurface }}
      />
      <span
        class="absolute top-[11%] right-[28%] h-[9%] w-[24%] rounded-lg"
        style={{ "background-color": colors().messageSurface }}
      />
      <span
        class="absolute top-[28%] left-[27%] h-[5%] w-[34%] rounded-sm"
        style={{ "background-color": LINE }}
      />
      <span
        class="absolute top-[38%] left-[27%] h-[5%] w-[26%] rounded-sm"
        style={{ "background-color": LINE }}
      />
      <span
        class="absolute right-[6%] bottom-[8%] left-[26%] flex h-[15%] items-center justify-between rounded-md px-1"
        style={{ "background-color": colors().surface, "box-shadow": OUTLINE }}
      >
        <span
          class="block h-[26%] w-[34%] rounded-full opacity-70"
          style={{ "background-color": LINE }}
        />
        <span
          class="block aspect-square h-[58%] rounded-full"
          style={{ "background-color": colors().messageAction }}
        />
      </span>
      <span
        class="absolute top-[8%] right-[5%] h-[46%] w-[20%] rounded-lg"
        style={{
          "background-color": colors().surface,
          "box-shadow": `${OUTLINE}, 0 2px 5px rgb(0 0 0 / 0.14)`,
        }}
      >
        <For each={dots()}>
          {(dot, row) => (
            <span
              class="absolute right-[11%] left-[11%] flex h-[20%] items-center gap-1"
              style={{ top: `${10 + row() * 30}%` }}
            >
              <span
                class="block aspect-square h-[26%] rounded-full opacity-55"
                style={{ "background-color": dot }}
              />
              <span class="block h-[30%] w-[52%] rounded-sm" style={{ "background-color": LINE }} />
            </span>
          )}
        </For>
      </span>
    </span>
  );
}

/** The app in miniature, whole or split between two themes. */
export function ThemeWireframe(props: { panes: readonly IWireframePane[] }) {
  return (
    <span
      aria-hidden="true"
      class="relative block h-[8.75rem] w-full overflow-hidden rounded-lg border border-border/60"
    >
      <For each={props.panes}>{(pane) => <Pane pane={pane} />}</For>
    </span>
  );
}
