import { createSignal } from "solid-js";

const TRANSITION =
  "transition-[width,height,border-width] duration-(--preview-duration) ease-out motion-reduce:transition-none";

/** A small window whose panels open and close at the chosen length when pressed. */
export function PanelAnimationsPreview(props: { duration: number }) {
  const [open, setOpen] = createSignal(true);
  return (
    <button
      type="button"
      aria-label="Replay panel animation preview"
      class="flex h-10 w-full cursor-pointer overflow-hidden rounded-lg border border-border bg-background p-1 shadow-xs/5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
      style={{ "--preview-duration": `${props.duration}ms` }}
      onClick={() => setOpen((held) => !held)}
    >
      <span
        aria-hidden="true"
        class={`h-full shrink-0 overflow-hidden rounded-md bg-sidebar ${TRANSITION} ${open() ? "w-4" : "w-0"}`}
      />
      <span aria-hidden="true" class="flex min-w-0 flex-1 flex-col px-1">
        <span class="flex min-h-0 flex-1 flex-col gap-1 pt-1">
          <span class="h-0.5 w-full rounded-full bg-muted-foreground/25" />
          <span class="h-0.5 w-4/5 rounded-full bg-muted-foreground/20" />
          <span class="h-0.5 w-3/5 rounded-full bg-muted-foreground/15" />
        </span>
        <span
          class={`flex shrink-0 items-center overflow-hidden bg-foreground/5 px-2 ${TRANSITION} ${open() ? "h-2 border-t border-border/70" : "h-0 border-t-0"}`}
        >
          <span class="h-px w-2/3 rounded-full bg-muted-foreground/25" />
        </span>
      </span>
      <span
        aria-hidden="true"
        class={`h-full shrink-0 overflow-hidden rounded-md bg-muted ${TRANSITION} ${open() ? "w-5" : "w-0"}`}
      />
    </button>
  );
}
