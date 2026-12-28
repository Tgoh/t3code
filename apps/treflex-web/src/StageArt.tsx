// Copies NightlySkyArt and DevBlueprintArt in apps/web/src/components/SidebarStageBackdrop.tsx.
import { createUniqueId, For, Show } from "solid-js";

import type { IStage } from "./environmentIdentity";

export function StageArt(props: { stage: IStage; compact?: boolean }) {
  return (
    <Show when={props.stage === "nightly"} fallback={<BlueprintArt compact={props.compact} />}>
      <NightArt compact={props.compact} />
    </Show>
  );
}

const STARS: readonly { X: number; Y: number; Radius: number; Opacity: number }[] = [
  { X: 14, Y: 10, Radius: 0.6, Opacity: 0.85 },
  { X: 38, Y: 22, Radius: 0.4, Opacity: 0.55 },
  { X: 58, Y: 8, Radius: 0.5, Opacity: 0.7 },
  { X: 84, Y: 16, Radius: 0.4, Opacity: 0.5 },
  { X: 104, Y: 7, Radius: 0.6, Opacity: 0.8 },
  { X: 126, Y: 20, Radius: 0.4, Opacity: 0.55 },
  { X: 148, Y: 11, Radius: 0.5, Opacity: 0.7 },
  { X: 170, Y: 24, Radius: 0.4, Opacity: 0.5 },
  { X: 192, Y: 9, Radius: 0.6, Opacity: 0.8 },
  { X: 214, Y: 18, Radius: 0.4, Opacity: 0.55 },
  { X: 236, Y: 8, Radius: 0.5, Opacity: 0.7 },
  { X: 258, Y: 20, Radius: 0.45, Opacity: 0.6 },
  { X: 278, Y: 11, Radius: 0.55, Opacity: 0.75 },
  { X: 26, Y: 34, Radius: 0.4, Opacity: 0.45 },
  { X: 118, Y: 34, Radius: 0.4, Opacity: 0.45 },
  { X: 202, Y: 32, Radius: 0.4, Opacity: 0.5 },
  { X: 268, Y: 34, Radius: 0.4, Opacity: 0.45 },
];

const SPARKLES = [
  { X: 70, Y: 28 },
  { X: 160, Y: 36 },
  { X: 246, Y: 26 },
] as const;

function NightArt(props: { compact?: boolean | undefined }) {
  const id = createUniqueId();
  return (
    <svg
      class="block size-full"
      fill="none"
      preserveAspectRatio="xMinYMin slice"
      viewBox={props.compact ? "96 0 8192 96" : "0 0 8192 96"}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={`${id}-sky`}
          x1="24"
          y1="0"
          x2="264"
          y2="96"
          gradientUnits="userSpaceOnUse"
          spreadMethod="reflect"
        >
          <stop style={{ "stop-color": "var(--stage-night-bottom)" }} />
          <stop offset="0.5" style={{ "stop-color": "var(--stage-night-mid)" }} />
          <stop offset="1" style={{ "stop-color": "var(--stage-night-top)" }} />
        </linearGradient>
        <radialGradient
          id={`${id}-glow`}
          cx="0"
          cy="0"
          r="1"
          gradientTransform="translate(216 18) rotate(137) scale(120 84)"
          gradientUnits="userSpaceOnUse"
        >
          <stop style={{ "stop-color": "var(--stage-night-glow-highlight)" }} stop-opacity="0.4" />
          <stop
            offset="0.5"
            style={{ "stop-color": "var(--stage-night-glow-secondary)" }}
            stop-opacity="0.16"
          />
          <stop offset="1" style={{ "stop-color": "var(--stage-night-bottom)" }} stop-opacity="0" />
        </radialGradient>
        <linearGradient
          id={`${id}-cloud`}
          x1="0"
          y1="60"
          x2="288"
          y2="96"
          gradientUnits="userSpaceOnUse"
        >
          <stop style={{ "stop-color": "var(--stage-night-highlight)" }} stop-opacity="0.5" />
          <stop
            offset="0.52"
            style={{ "stop-color": "var(--stage-night-secondary)" }}
            stop-opacity="0.62"
          />
          <stop
            offset="1"
            style={{ "stop-color": "var(--stage-night-tertiary)" }}
            stop-opacity="0.5"
          />
        </linearGradient>
        <filter
          id={`${id}-soft`}
          x="-24"
          y="-24"
          width="336"
          height="144"
          filterUnits="userSpaceOnUse"
        >
          <feGaussianBlur stdDeviation="4" />
        </filter>
        <pattern id={`${id}-stars`} width="288" height="96" patternUnits="userSpaceOnUse">
          <g style={{ fill: "var(--stage-night-line)" }}>
            <For each={STARS}>
              {(star) => (
                <circle cx={star.X} cy={star.Y} r={star.Radius} fill-opacity={star.Opacity} />
              )}
            </For>
          </g>
          <g
            style={{ stroke: "var(--stage-night-sparkle)" }}
            stroke-linecap="round"
            stroke-opacity="0.7"
            stroke-width="0.6"
          >
            <For each={SPARKLES}>
              {(sparkle) => (
                <path
                  d={`M${sparkle.X - 1.5} ${sparkle.Y}H${sparkle.X + 1.5}M${sparkle.X} ${sparkle.Y - 1.5}V${sparkle.Y + 1.5}`}
                />
              )}
            </For>
          </g>
        </pattern>
        <pattern id={`${id}-glows`} width="640" height="96" patternUnits="userSpaceOnUse">
          <rect width="640" height="96" fill={`url(#${id}-glow)`} />
        </pattern>
      </defs>
      <rect width="100%" height="96" fill={`url(#${id}-sky)`} />
      <rect width="100%" height="96" fill={`url(#${id}-glows)`} />
      <rect width="100%" height="96" fill={`url(#${id}-stars)`} />
      <g filter={`url(#${id}-soft)`}>
        <path
          d="M-12 88C-12 74 0 63 14 63C18 50 30 41 44 41C58 41 70 49 74 62C79 57 86 54 94 54C110 54 123 66 124 82C132 83 138 88 141 96H-12V88Z"
          fill={`url(#${id}-cloud)`}
        />
      </g>
      <g filter={`url(#${id}-soft)`}>
        <path
          d="M150 96C151 84 161 75 173 75C176 64 186 57 198 57C210 57 220 64 223 75C231 75 238 80 241 87C250 87 257 91 260 96H150Z"
          fill={`url(#${id}-cloud)`}
          fill-opacity="0.8"
        />
      </g>
    </svg>
  );
}

function BlueprintArt(props: { compact?: boolean | undefined }) {
  const id = createUniqueId();
  return (
    <svg
      class="block size-full"
      fill="none"
      preserveAspectRatio="xMinYMin slice"
      viewBox={props.compact ? "64 0 8192 96" : "0 0 8192 96"}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={`${id}-paper`}
          x1="60"
          y1="0"
          x2="220"
          y2="96"
          gradientUnits="userSpaceOnUse"
          spreadMethod="reflect"
        >
          <stop style={{ "stop-color": "var(--stage-art-bottom)" }} />
          <stop offset="0.5" style={{ "stop-color": "var(--stage-art-mid)" }} />
          <stop offset="1" style={{ "stop-color": "var(--stage-art-top)" }} />
        </linearGradient>
        <radialGradient
          id={`${id}-glow`}
          cx="0"
          cy="0"
          r="1"
          gradientTransform="translate(216 14) rotate(137) scale(120 84)"
          gradientUnits="userSpaceOnUse"
        >
          <stop style={{ "stop-color": "var(--stage-art-highlight)" }} stop-opacity="0.4" />
          <stop
            offset="0.52"
            style={{ "stop-color": "var(--stage-art-secondary)" }}
            stop-opacity="0.16"
          />
          <stop offset="1" style={{ "stop-color": "var(--stage-art-bottom)" }} stop-opacity="0" />
        </radialGradient>
        <radialGradient
          id={`${id}-celeste`}
          cx="0"
          cy="0"
          r="1"
          gradientTransform="translate(474 44) rotate(166) scale(156 92)"
          gradientUnits="userSpaceOnUse"
        >
          <stop
            style={{ "stop-color": "var(--stage-art-celeste-highlight)" }}
            stop-opacity="0.34"
          />
          <stop
            offset="0.5"
            style={{ "stop-color": "var(--stage-art-celeste-secondary)" }}
            stop-opacity="0.18"
          />
          <stop offset="1" style={{ "stop-color": "var(--stage-art-bottom)" }} stop-opacity="0" />
        </radialGradient>
        <radialGradient
          id={`${id}-violet`}
          cx="0"
          cy="0"
          r="1"
          gradientTransform="translate(704 18) rotate(145) scale(132 88)"
          gradientUnits="userSpaceOnUse"
        >
          <stop style={{ "stop-color": "var(--stage-art-violet-highlight)" }} stop-opacity="0.3" />
          <stop
            offset="0.52"
            style={{ "stop-color": "var(--stage-art-tertiary)" }}
            stop-opacity="0.14"
          />
          <stop offset="1" style={{ "stop-color": "var(--stage-art-bottom)" }} stop-opacity="0" />
        </radialGradient>
        <pattern id={`${id}-minor`} width="8" height="8" patternUnits="userSpaceOnUse">
          <path
            d="M8 0H0V8"
            style={{ stroke: "var(--stage-art-grid-line)" }}
            stroke-opacity="0.14"
            stroke-width="0.5"
          />
        </pattern>
        <pattern id={`${id}-major`} width="32" height="32" patternUnits="userSpaceOnUse">
          <path
            d="M32 0H0V32"
            style={{ stroke: "var(--stage-art-grid-line)" }}
            stroke-opacity="0.26"
            stroke-width="0.6"
          />
        </pattern>
        <pattern id={`${id}-ruler`} width="32" height="6" patternUnits="userSpaceOnUse">
          <path
            d="M4 0V2.5M12 0V2.5M20 0V4M28 0V2.5"
            style={{ stroke: "var(--stage-art-line)" }}
            stroke-opacity="0.5"
            stroke-width="0.5"
          />
        </pattern>
        <pattern id={`${id}-glows`} width="768" height="96" patternUnits="userSpaceOnUse">
          <rect width="768" height="96" fill={`url(#${id}-glow)`} />
          <rect width="768" height="96" fill={`url(#${id}-celeste)`} />
          <rect width="768" height="96" fill={`url(#${id}-violet)`} />
        </pattern>
        <pattern id={`${id}-notes`} width="768" height="96" patternUnits="userSpaceOnUse">
          <g
            style={{ stroke: "var(--stage-art-line)" }}
            stroke-linecap="round"
            stroke-opacity="0.6"
            stroke-width="0.7"
          >
            <path d="M180 64H264" stroke-dasharray="5 4" />
            <path d="M180 61V67M264 61V67" />
            <path d="M276 10V44" stroke-dasharray="4 4" stroke-opacity="0.5" />
            <path d="M273 10H279M273 44H279" stroke-opacity="0.5" />
            <path d="M348 30H428" stroke-dasharray="3.5 5" stroke-opacity="0.5" />
            <path d="M348 27V33M428 27V33" stroke-opacity="0.5" />
            <path d="M512 48V80" stroke-dasharray="5 3" stroke-opacity="0.45" />
            <path d="M509 48H515M509 80H515" stroke-opacity="0.45" />
            <path d="M590 70H724" stroke-dasharray="7 4" stroke-opacity="0.55" />
            <path d="M590 67V73M724 67V73" stroke-opacity="0.55" />
          </g>
          <g
            style={{ stroke: "var(--stage-art-line)" }}
            stroke-linecap="round"
            stroke-opacity="0.55"
            stroke-width="0.6"
          >
            <path d="M34 60L38 64M38 60L34 64" />
            <path d="M228 26H234M231 23V29" />
            <path d="M143 51H149M146 48V54" />
            <path d="M316 16L322 22M322 16L316 22" />
            <path d="M468 70H476M472 66V74" />
            <path d="M558 28L564 34M564 28L558 34" />
            <path d="M742 44H750M746 40V48" />
          </g>
          <g style={{ stroke: "var(--stage-art-line)" }} stroke-opacity="0.35" stroke-width="0.6">
            <circle cx="196" cy="38" r="13" stroke-dasharray="3.5 4" />
            <path d="M196 33V43M191 38H201" stroke-opacity="0.6" stroke-width="0.4" />
            <circle cx="414" cy="64" r="10" stroke-dasharray="2.5 3.5" />
            <path d="M414 60V68M410 64H418" stroke-opacity="0.6" stroke-width="0.4" />
            <circle cx="648" cy="32" r="15" stroke-dasharray="4 5" />
            <path d="M648 26V38M642 32H654" stroke-opacity="0.6" stroke-width="0.4" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="96" fill={`url(#${id}-paper)`} />
      <rect width="100%" height="96" fill={`url(#${id}-glows)`} />
      <rect width="100%" height="96" fill={`url(#${id}-minor)`} />
      <rect width="100%" height="96" fill={`url(#${id}-major)`} />
      <rect width="100%" height="6" fill={`url(#${id}-ruler)`} />
      <rect width="100%" height="96" fill={`url(#${id}-notes)`} />
    </svg>
  );
}
