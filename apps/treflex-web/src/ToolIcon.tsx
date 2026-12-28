import type { WorkEntryIconName } from "@t3tools/client-runtime/work-log/entry-icon";
import type { ToolActivityIcon } from "@t3tools/contracts";
import { toolActivityFaviconUrl } from "@t3tools/shared/favicon";
import { Dynamic } from "@solidjs/web";
import { type Component, createSignal, Show, untrack } from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import { T3Mark } from "./brand";
import Environment from "./Environment";
import {
  Bot,
  Brain,
  Check,
  CircleAlert,
  Code2,
  Eye,
  GitPullRequestArrow,
  Globe,
  Hammer,
  ListTodo,
  MessageCircle,
  Search,
  Smartphone,
  SquarePen,
  Terminal,
  Wrench,
  X,
  Zap,
} from "./icons";
import { useMediaUrl } from "./Markdown";
import { colorScheme } from "./Preferences";

// Follows apps/web/src/components/chat/TimelineToolActivityIcon.tsx.

function BrowserApp(props: { class?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={props.class}
      aria-hidden="true"
    >
      <path d="M8.5 19H7.2C4.4 19 3 17.5 3 14.6V7.4C3 4.5 4.5 3 7.4 3h8.2C18.5 3 20 4.5 20 7.4v2.4" />
      <circle cx="7.4" cy="7.2" r="0.75" fill="currentColor" stroke="none" />
      <path d="M11.2 7.2h4.3" />
      <path d="m12.4 11.4 7.5 2.6-3.4 1.6-1.5 3.6z" fill="currentColor" stroke="none" />
    </svg>
  );
}

const GLYPHS: Record<WorkEntryIconName, Component<{ class?: string; "aria-hidden"?: "true" }>> = {
  "pull-request": GitPullRequestArrow,
  bot: Bot,
  brain: Brain,
  browser: BrowserApp,
  computer: BrowserApp,
  code: Code2,
  device: Smartphone,
  "t3-code": T3Mark,
  check: Check,
  "list-todo": ListTodo,
  "circle-alert": CircleAlert,
  eye: Eye,
  globe: Globe,
  hammer: Hammer,
  search: Search,
  "message-circle": MessageCircle,
  "square-pen": SquarePen,
  terminal: Terminal,
  wrench: Wrench,
  x: X,
  zap: Zap,
};

function Glyph(props: { name: WorkEntryIconName; size: string }) {
  return (
    <Dynamic
      component={GLYPHS[props.name]}
      class={`block shrink-0 stroke-2 opacity-70 light:brightness-60 ${props.size}`}
      aria-hidden="true"
    />
  );
}

const loadedImages = new Set<string>();

function ImageIcon(props: { src: string; name: WorkEntryIconName; size: string }) {
  const [loaded, setLoaded] = createSignal(untrack(() => loadedImages.has(props.src)));
  return (
    <>
      <Show when={!loaded()}>
        <Glyph name={props.name} size={props.size} />
      </Show>
      <span
        class={`shrink-0 overflow-hidden rounded-xs bg-background dark:opacity-70 ${props.size} ${loaded() ? "inline-block" : "hidden"}`}
      >
        <img
          src={props.src}
          alt=""
          aria-hidden="true"
          decoding="async"
          referrerpolicy="no-referrer"
          class="block size-full object-contain light:brightness-70"
          onLoad={() => {
            loadedImages.add(props.src);
            setLoaded(true);
          }}
          onError={() => {
            loadedImages.delete(props.src);
            setLoaded(false);
          }}
        />
      </span>
    </>
  );
}

function NativeAppIcon(props: {
  app: Extract<ToolActivityIcon, { readonly _tag: "native-app" }>["app"];
  name: WorkEntryIconName;
}) {
  const asset = useMediaUrl({ _tag: "native-app-icon", app: untrack(() => props.app) });
  return (
    <Show when={asset.state.Url} keyed fallback={<Glyph name={props.name} size="size-5" />}>
      {(src) => <ImageIcon src={src} name={props.name} size="size-5" />}
    </Show>
  );
}

/** A tool's own icon, or the named glyph where it has none or its image doesn't load. */
export function ToolIcon(props: { icon?: ToolActivityIcon | undefined; name: WorkEntryIconName }) {
  const environment = useProvider(Environment);
  const scheme = useSelect(colorScheme, environment);
  const app = () => (props.icon?._tag === "native-app" ? props.icon.app : null);
  const src = () => {
    const held = props.icon;
    if (held?._tag === "website") return toolActivityFaviconUrl(held, scheme(), 32);
    if (held?._tag !== "themed-logo") return null;
    return scheme() === "dark" ? (held.logoUrlDark ?? held.logoUrl) : held.logoUrl;
  };
  return (
    <Show
      when={app()}
      fallback={
        <Show when={src()} keyed fallback={<Glyph name={props.name} size="size-4" />}>
          {(held) => <ImageIcon src={held} name={props.name} size="size-4" />}
        </Show>
      }
    >
      {(held) => <NativeAppIcon app={held()} name={props.name} />}
    </Show>
  );
}
