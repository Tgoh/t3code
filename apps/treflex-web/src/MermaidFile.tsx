import { Show } from "solid-js";

import { SurfaceLoading } from "./fileSurface";
import { mayLoadResources } from "./mermaid";
import MermaidDiagram from "./MermaidDiagram";

// Follows apps/web/src/components/files/MermaidViewer.tsx.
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
        <MermaidDiagram source={props.text} loading={<SurfaceLoading />} />
      </div>
    </Show>
  );
}
