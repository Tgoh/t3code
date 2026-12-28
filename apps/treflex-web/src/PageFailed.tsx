import { errorText } from "./errorText";
import { Button } from "./ui/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/Empty";

/** Stands in for the browser's floating player, over the chat it would have covered. */
export function PlayerFailed(props: { error: unknown; onClose: () => void }) {
  return (
    <div
      role="alert"
      class="absolute inset-x-3 top-3 z-[49] mx-auto flex max-w-sm flex-col gap-3 rounded-lg border border-border bg-popover p-3 text-sm shadow-lg"
    >
      <p class="m-0 wrap-anywhere">
        The floating browser couldn't be shown. {errorText(props.error)}. Reload to try again.
        Drafts are kept.
      </p>
      <div class="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => props.onClose()}>
          Close
        </Button>
        <Button size="sm" onClick={() => location.reload()}>
          Reload
        </Button>
      </div>
    </div>
  );
}

/** Stands in for a page that couldn't be loaded or shown, leaving the rest of the app up. */
export function PageFailed(props: { name: string; error: unknown; onClose: () => void }) {
  return (
    <div role="alert" class="flex h-full min-h-0 flex-col">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{props.name} couldn't be shown</EmptyTitle>
          <EmptyDescription class="wrap-anywhere">
            {errorText(props.error)}. Reload to try again. Drafts are kept.
          </EmptyDescription>
        </EmptyHeader>
        <div class="flex gap-2">
          <Button onClick={() => location.reload()}>Reload</Button>
          <Button variant="outline" onClick={() => props.onClose()}>
            Close
          </Button>
        </div>
      </Empty>
    </div>
  );
}
