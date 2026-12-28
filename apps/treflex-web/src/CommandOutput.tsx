import {
  TERMINAL_PALETTES,
  terminalOutputSpans,
  type TerminalSpanStyle,
} from "@t3tools/shared/terminalOutput";
import { useResource, useEntity, useProvider, useSelect } from "treflex-solid";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";

import Environment from "./Environment";
import { isPressMove } from "./pressPointer";
import ThreadSession from "./ThreadSession";
import type { IToolDetail } from "./ToolDetail";
import { Caught } from "./ui/Caught";
import { ERROR_TEXT } from "./ui/notice";
import { colorScheme } from "./Preferences";

const cssOf = (style: TerminalSpanStyle) => ({
  color: style.color,
  "background-color": style.backgroundColor,
  "font-weight": style.fontWeight,
  opacity: style.opacity,
  "font-style": style.fontStyle,
  "text-decoration-line": style.textDecorationLine,
});

export const WORK_PRE =
  "m-0 max-h-64 overflow-auto font-mono text-(length:--font-size-code,11px) leading-[1.625] wrap-anywhere whitespace-pre-wrap text-secondary-label";

const NOTE = "m-0 text-xs text-muted-foreground italic";

// Follows useFetchedTurnItem in apps/web/src/components/chat/V2ItemInspector.tsx.
export function ToolDetailNote(props: { detail: IToolDetail }) {
  return (
    <Show
      when={props.detail.Error}
      fallback={
        <Show
          when={props.detail.Missing}
          fallback={
            <Show when={props.detail.Item === null}>
              <p class={NOTE}>Loading output…</p>
            </Show>
          }
        >
          <p class={NOTE}>Output is no longer available.</p>
        </Show>
      }
    >
      {(error) => <p class={ERROR_TEXT}>Couldn't load output: {error()}</p>}
    </Show>
  );
}

const MIN_OUTPUT_HEIGHT = 16;
const MAX_OUTPUT_HEIGHT = 640;

function ResizeHandle(props: {
  output: HTMLElement | undefined;
  onResize: (height: number | undefined) => void;
}) {
  const [height, setHeight] = createSignal(MIN_OUTPUT_HEIGHT);
  const [minHeight, setMinHeight] = createSignal(MIN_OUTPUT_HEIGHT);
  const [viewport, setViewport] = createSignal(window.innerHeight);
  const readViewport = () => setViewport(window.innerHeight);
  window.addEventListener("resize", readViewport);
  onCleanup(() => window.removeEventListener("resize", readViewport));
  createEffect(
    () => props.output,
    (output) => {
      if (output === undefined) return;
      const measure = () => {
        setHeight(output.offsetHeight);
        setMinHeight(MIN_OUTPUT_HEIGHT + output.offsetHeight - output.clientHeight);
      };
      const observer = new ResizeObserver(measure);
      observer.observe(output);
      return () => observer.disconnect();
    },
  );
  const maxHeight = () => Math.min(MAX_OUTPUT_HEIGHT, Math.floor(viewport() * 0.6));
  const resize = (next: number) =>
    props.onResize(Math.max(minHeight(), Math.min(maxHeight(), next)));
  let drag: { pointerId: number; pointerType: string; offset: number } | null = null;
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize command output"
      aria-valuemin={minHeight()}
      aria-valuemax={Math.max(height(), maxHeight())}
      aria-valuenow={height()}
      tabindex={0}
      class="group/resize -mx-3 -mb-1.5 flex h-3 cursor-row-resize touch-none items-center justify-center outline-none select-none any-pointer-coarse:h-5"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag !== null || props.output === undefined) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag = {
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          offset: event.clientY - props.output.offsetHeight,
        };
      }}
      onPointerMove={(event) => {
        if (drag !== null && isPressMove(drag, event)) resize(event.clientY - drag.offset);
      }}
      onLostPointerCapture={(event) => {
        if (drag?.pointerId === event.pointerId) drag = null;
      }}
      onDblClick={() => props.onResize(undefined)}
      onKeyDown={(event) => {
        switch (event.key) {
          case "ArrowUp":
            resize(height() - 16);
            break;
          case "ArrowDown":
            resize(height() + 16);
            break;
          case "Home":
            resize(minHeight());
            break;
          case "End":
            resize(maxHeight());
            break;
          case "Enter":
            props.onResize(undefined);
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <span
        aria-hidden="true"
        class="h-0.5 w-8 rounded-full bg-muted-foreground/35 group-hover/resize:bg-muted-foreground group-focus-visible/resize:bg-primary group-active/resize:bg-primary"
      />
    </div>
  );
}

// Follows CommandOutputPanel in apps/web/src/components/chat/CommandOutputPanel.tsx.
export function CommandOutput(props: { itemId: string; compact?: boolean }) {
  const environment = useProvider(Environment);
  const environmentColorScheme = useSelect(colorScheme, environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const output = useResource(() => sessionState().CommandOutputs[props.itemId], "Command/Output");
  const spans = createMemo(() =>
    terminalOutputSpans(output.value()?.Text ?? "", TERMINAL_PALETTES[environmentColorScheme()]),
  );
  const [scroller, setScroller] = createSignal<HTMLPreElement>();
  const [following, setFollowing] = createSignal(true);
  const [height, setHeight] = createSignal<number>();
  createEffect(
    () => {
      // Not spans(): an effect that reads a throw logs it again, outside the boundary's report.
      void output.value()?.Text;
      const element = scroller();
      return element !== undefined && following() ? element : undefined;
    },
    (element) => {
      if (element !== undefined) element.scrollTop = element.scrollHeight;
    },
  );
  return (
    <Show when={output.value()} fallback={<p class={NOTE}>Loading output…</p>}>
      {(shown) => (
        <>
          <Show when={shown().Error}>
            <p class={ERROR_TEXT}>Couldn't load output: {shown().Error}</p>
          </Show>
          <Show
            when={shown().Text !== ""}
            fallback={
              <Show when={!shown().Running && shown().Error === null}>
                <p class={NOTE}>No output.</p>
              </Show>
            }
          >
            <pre
              class={`m-0 overflow-auto font-[inherit] text-muted-foreground ${props.compact ? "whitespace-pre" : "whitespace-pre-wrap wrap-anywhere"} ${height() !== undefined ? "max-h-[60dvh]" : props.compact ? "max-h-16" : "max-h-80"}`}
              style={{ height: height() === undefined ? undefined : `${height()}px` }}
              ref={setScroller}
              onScroll={(event) => {
                const element = event.currentTarget;
                setFollowing(element.scrollHeight - element.scrollTop - element.clientHeight < 8);
              }}
            >
              <Show when={shown().Truncated}>
                <div class="italic">Earlier output not shown</div>
              </Show>
              <Caught fallback={shown().Text}>
                <For each={spans()} keyed={false}>
                  {(span) => (
                    <Show when={span().style} fallback={span().text}>
                      {(style) => <span style={cssOf(style())}>{span().text}</span>}
                    </Show>
                  )}
                </For>
              </Caught>
            </pre>
            <ResizeHandle output={scroller()} onResize={setHeight} />
          </Show>
        </>
      )}
    </Show>
  );
}
