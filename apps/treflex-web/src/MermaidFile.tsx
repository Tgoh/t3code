import { createEffect, createSignal, onCleanup, Show } from "solid-js";

import { SurfaceLoading } from "./fileSurface";
import { ImageDialog } from "./ImageDialog";
import { diagramImage, loadMermaid, mayLoadResources } from "./mermaid";
import { Button } from "./ui/Button";
import { Presence } from "./ui/Presence";

// Follows apps/web/src/components/files/MermaidViewer.tsx and
// apps/web/src/components/chat/MermaidDiagram.tsx.

interface IProblem {
  Message: string;
  /** The renderer didn't load, so trying again can help. */
  Unloaded: boolean;
}

function MermaidDiagram(props: { source: string }) {
  let container!: HTMLSpanElement;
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
    () => ({ Source: props.source.trim(), Attempt: attempt() }),
    ({ Source }) => {
      let ended = false;
      let mounted: { destroy: () => void } | null = null;
      void loadMermaid(Source).then(
        (mount) => {
          if (ended) return;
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
        },
        () => {
          if (!ended)
            setProblem({ Message: "The diagram renderer failed to load.", Unloaded: true });
        },
      );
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
          <div role="alert">
            <div class="flex items-center justify-between gap-2">
              <p class="text-xs text-destructive">Unable to render diagram: {shown().Message}</p>
              <Show when={shown().Unloaded}>
                <Button size="xs" variant="ghost" onClick={() => setAttempt(attempt() + 1)}>
                  Retry
                </Button>
              </Show>
            </div>
            <pre class="mt-2 overflow-auto font-mono text-xs whitespace-pre-wrap">
              {props.source}
            </pre>
          </div>
        )}
      </Show>
      <Show when={!drawn() && problem() === null}>
        <SurfaceLoading />
      </Show>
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
          <ImageDialog src={src()} alt="Mermaid diagram" onClose={() => setExpanded(null)} />
        )}
      </Presence>
    </>
  );
}

export default function MermaidFile(props: { text: string }) {
  return (
    <Show
      when={!mayLoadResources(props.text)}
      fallback={
        <div role="alert" class="p-6 text-xs text-muted-foreground">
          This diagram contains resource URLs, markup, node metadata, or custom configuration. Show
          Mermaid source to inspect it safely.
        </div>
      }
    >
      <div class="flex min-h-0 flex-1 flex-col overflow-auto p-6">
        <MermaidDiagram source={props.text} />
      </div>
    </Show>
  );
}
