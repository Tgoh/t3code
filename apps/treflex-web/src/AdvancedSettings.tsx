import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";

import { ChevronRight } from "./icons";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";

// Follows apps/web/src/components/settings/AdvancedSettings.tsx.
/** Folds a section's power-user rows; `settingIds` are those rows', so a search opens the fold. */
export function AdvancedSettings(props: { settingIds: readonly string[]; children: JSX.Element }) {
  const [open, setOpen] = createSignal(false);
  return (
    <Collapsible open={open()} onOpenChange={setOpen}>
      <CollapsibleTrigger
        data-setting-fold={props.settingIds.join(" ")}
        class="group flex min-h-10 w-full items-center gap-1.5 rounded-b-xl px-4 text-left text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-panel-open:rounded-none"
      >
        <ChevronRight
          aria-hidden="true"
          class="size-3.5 shrink-0 transition-transform duration-150 group-data-panel-open:rotate-90 motion-reduce:transition-none"
        />
        Advanced
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div class="border-t border-border/60 [&>*+*]:border-t">{props.children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
