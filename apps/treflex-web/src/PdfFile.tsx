import type { AssetResource } from "@t3tools/contracts";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { lazy, Loading, Show, untrack } from "solid-js";

import { SurfaceFailure, SurfaceLoading, useReconnects, useSignedMedia } from "./fileSurface";

const PdfViewer = lazy(() => import("./PdfViewer"));

// Follows PdfDocument in apps/web/src/components/files/BrowserDocumentFrame.tsx.

/**
 * Whether the browser's own viewer opens the file. WebKit on iOS shows a frame only the first page,
 * whatever `pdfViewerEnabled` says.
 */
const opensNatively = () =>
  isLocalLoopbackHost(location.hostname) &&
  navigator.pdfViewerEnabled &&
  !/iPad|iPhone|iPod/.test(navigator.userAgent) &&
  !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export default function PdfFile(props: {
  resource: AssetResource;
  title: string;
  /** The workspace changes seen since the file opened; 0 for an attachment. */
  revision: number;
  positionKey: string;
}) {
  const { media, latest, revisionKey } = useSignedMedia(
    untrack(() => props.resource),
    () => props.revision,
  );
  const reconnects = useReconnects();
  return (
    <Show
      when={!media.state.Failed}
      fallback={
        <SurfaceFailure message="This file is unavailable." onRetry={() => void media.retry()} />
      }
    >
      <Show when={latest() !== null} fallback={<SurfaceLoading />}>
        {/* A renewed URL for the same revision leaves the open document alone. */}
        <Show when={revisionKey() ?? "unknown"} keyed>
          {(revision) =>
            opensNatively() ? (
              // oxlint-disable-next-line react/iframe-missing-sandbox -- Chromium's PDF plugin won't run in a sandboxed frame, and the URL is for this file alone.
              <iframe
                src={`${untrack(latest)!.split("#", 1)[0]}#navpanes=0&view=FitH`}
                title={props.title}
                class="block h-full min-h-0 w-full flex-1 border-0 bg-white"
              />
            ) : (
              <Loading fallback={<SurfaceLoading />}>
                <PdfViewer
                  src={latest() ?? ""}
                  revision={revision}
                  title={props.title}
                  local={isLocalLoopbackHost(location.hostname)}
                  reconnects={reconnects()}
                  positionKey={props.positionKey}
                  onRenew={async () => void (await media.reload())}
                />
              </Loading>
            )
          }
        </Show>
      </Show>
    </Show>
  );
}
