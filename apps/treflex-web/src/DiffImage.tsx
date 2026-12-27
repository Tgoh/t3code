import type { AssetResource } from "@t3tools/contracts";
import { createSignal, untrack } from "solid-js";

import { type IPlaybackSource, shownImage } from "./filePreview";
import { useSignedMedia } from "./fileSurface";
import { ShownImage } from "./Markdown";

// Follows `renderImagePreview` in apps/web/src/components/DiffPanel.tsx.
/** A changed image as the working tree has it, read again when `revision` moves. */
export function DiffImage(props: { resource: AssetResource; name: string; revision: number }) {
  const { media, latest } = useSignedMedia(
    untrack(() => props.resource),
    () => props.revision,
  );
  const [shown] = createSignal<IPlaybackSource | null>((held) =>
    shownImage(held ?? null, latest(), media.state.FileRevision),
  );
  return (
    <div class="flex justify-center p-3">
      <ShownImage
        src={shown()?.Src ?? null}
        sourceFailed={media.state.Failed}
        size={media.state.Size ?? null}
        alt={props.name}
        standalone
        source={{ Resource: props.resource }}
        onSourceError={media.failed}
      />
    </div>
  );
}
