import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js";

import { ImageDialog } from "./ImageDialog";
import { diagramImage, loadMermaid, readyMermaid } from "./mermaid";
import { Button } from "./ui/Button";
import { Presence } from "./ui/Presence";

// Follows apps/web/src/components/chat/MermaidDiagram.tsx.

interface IProblem {
  Message: string;
  /** The renderer didn't load, so trying again can help. */
  Unloaded: boolean;
}

export default function MermaidDiagram(props: { source: string; loading: JSX.Element }) {
  let container!: HTMLSpanElement;
  const source = createMemo(() => props.source.trim());
  const [attempt, setAttempt] = createSignal(0);
  const [drawn, setDrawn] = createSignal(false);
  const [problem, setProblem] = createSignal<IProblem | null>(null);
  const [expanded, setExpanded] = createSignal<string | null>(null);
  let image: string | null = null;
  const dropImage = () => {
    if (image !== null) URL.revokeObjectURL(image);
    image = null;
  };
  onCleanup(dropImage);
  createEffect(
    () => ({ Source: source(), Attempt: attempt() }),
    ({ Source }) => {
      let ended = false;
      let mounted: { destroy: () => void } | null = null;
      const draw = () => {
        const mount = readyMermaid(Source);
        if (mount === null) return false;
        mounted = mount(container, {
          onRender: () => {
            setProblem(null);
            setDrawn(true);
          },
          onError: (error) =>
            setProblem({
              Message:
                error instanceof Error ? error.message : "The diagram could not be rendered.",
              Unloaded: false,
            }),
        });
        return true;
      };
      // A row the timeline mounts again draws before it paints, so its height doesn't jump.
      if (!draw()) {
        void loadMermaid(Source).then(
          () => {
            if (!ended) draw();
          },
          () => {
            if (!ended)
              setProblem({ Message: "The diagram renderer failed to load.", Unloaded: true });
          },
        );
      }
      return () => {
        ended = true;
        mounted?.destroy();
      };
    },
  );
  const expand = () => {
    const svg = container.querySelector("svg");
    if (svg === null) return;
    dropImage();
    image = URL.createObjectURL(diagramImage(svg));
    setExpanded(image);
  };
  return (
    <>
      <Show when={problem()}>
        {(shown) => (
          <div>
            <div class="flex items-center justify-between gap-2">
              <p class="m-0 text-xs text-destructive">
                Unable to render diagram: {shown().Message}
              </p>
              <Show when={shown().Unloaded}>
                <Button size="xs" variant="ghost" onClick={() => setAttempt(attempt() + 1)}>
                  Retry
                </Button>
              </Show>
            </div>
            <pre class="mt-2 mb-0 overflow-auto font-mono text-xs whitespace-pre-wrap">
              {props.source}
            </pre>
          </div>
        )}
      </Show>
      <Show when={!drawn() && problem() === null}>{props.loading}</Show>
      <button
        type="button"
        aria-label="Expand diagram"
        hidden={!drawn() || problem() !== null}
        class="block w-full shrink-0 cursor-zoom-in rounded-md [&_*]:animate-none! focus-visible:outline-2 focus-visible:outline-ring"
        onClick={expand}
      >
        <span ref={container} class="flex w-full justify-center" />
      </button>
      <Presence when={expanded()}>
        {(src) => (
          <ImageDialog
            src={src()}
            alt="Mermaid diagram"
            mimeType="image/svg+xml"
            onClose={() => setExpanded(null)}
          />
        )}
      </Presence>
    </>
  );
}
