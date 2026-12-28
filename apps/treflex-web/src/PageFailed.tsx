import { errorText } from "./errorText";
import { Button } from "./ui/Button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/Empty";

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
