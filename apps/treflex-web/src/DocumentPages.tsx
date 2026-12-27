import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { createSignal, Show } from "solid-js";

import { createDocumentPage } from "./DocumentFrame";
import { SurfaceAction } from "./FileHeader";
import { NOTICE, SUBHEADER } from "./fileSurface";
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from "./icons";
import type { OfficeWorkerResult } from "./officeStock";

// Follows DocumentPages.tsx and ExtendedOfficeViewer in OfficeViewer.tsx, in
// apps/web/src/components/files.

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;
const ZOOM_STEP = 0.25;

/** An OpenDocument text or presentation, or a rich text file, as untrusted text and images. */
export default function DocumentPages(props: {
  document: Extract<OfficeWorkerResult, { type: "document" }>;
  name: string;
  sizeBytes: number;
}) {
  const [index, setIndex] = createSignal(0);
  const [zoom, setZoom] = createSignal(1);
  const count = () => props.document.pages.length;
  const noun = () => props.document.navigation;
  const title = () => props.document.pages[index()]?.title ?? `Page ${index() + 1}`;
  const page = createDocumentPage({
    html: () => props.document.pages[index()]?.html ?? "",
    zoom,
    output: false,
  });
  return (
    <>
      <Show when={count() > 1}>
        <div class={SUBHEADER}>
          <SurfaceAction
            label={`Previous ${noun()}`}
            disabled={index() === 0}
            onPress={() => setIndex(index() - 1)}
          >
            <ChevronLeft class="size-3.5" />
          </SurfaceAction>
          <span class="flex-1 text-center text-xs tabular-nums" aria-live="polite">
            {`${noun() === "slide" ? "Slide" : "Page"} ${index() + 1} of ${count()}`}
          </span>
          <SurfaceAction
            label={`Next ${noun()}`}
            disabled={index() + 1 >= count()}
            onPress={() => setIndex(index() + 1)}
          >
            <ChevronRight class="size-3.5" />
          </SurfaceAction>
        </div>
      </Show>
      <div role="status" class={NOTICE}>
        Text and images. Layout and embedded objects may differ from the original.
      </div>
      <div class="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-border/60 px-3 py-1 text-xs text-muted-foreground">
        <span class="min-w-0 flex-1 tabular-nums" role="status">
          {`${count()} ${noun()}${count() === 1 ? "" : "s"} · ${formatAttachmentSize(props.sizeBytes, undefined, undefined)}`}
        </span>
        <SurfaceAction
          label="Decrease reading size"
          disabled={zoom() <= MIN_ZOOM}
          onPress={() => setZoom(zoom() - ZOOM_STEP)}
        >
          <Minus class="size-3.5" />
        </SurfaceAction>
        <span class="min-w-10 text-center tabular-nums">{Math.round(zoom() * 100)}%</span>
        <SurfaceAction
          label="Increase reading size"
          disabled={zoom() >= MAX_ZOOM}
          onPress={() => setZoom(zoom() + ZOOM_STEP)}
        >
          <Plus class="size-3.5" />
        </SurfaceAction>
        <SurfaceAction
          label="Reset reading size"
          disabled={zoom() === 1}
          onPress={() => setZoom(1)}
        >
          <RotateCcw class="size-3.5" />
        </SurfaceAction>
      </div>
      {/* A new frame for each page: one given a new srcdoc adds a step to the browser's history. */}
      <Show when={page()} keyed>
        {(source) => (
          <iframe
            title={`${props.name}: ${title()}`}
            srcdoc={source}
            sandbox=""
            class="min-h-0 w-full flex-1 border-0"
          />
        )}
      </Show>
    </>
  );
}
