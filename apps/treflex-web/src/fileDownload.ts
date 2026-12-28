import type { AssetResource } from "@t3tools/contracts";
import { createProvider, useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { signDownload } from "./Files";
import { EMPTY_MEDIA_URL, type IMediaUrl, retryMediaUrl } from "./markdownImage";
import { toastManager } from "./ui/toastStore";

const FreshUrl = createProvider<IMediaUrl>("FreshUrl", { component: true });

// Follows `prepareDownload` in apps/web/src/components/files/AttachmentFilePreview.tsx and
// WorkspacePdfSaveAction in FilePreviewPanel.tsx.
/** Signs a file's URL again on each call, so neither an expired one nor a rewritten file is read. */
export function useFreshUrl(): (resource: AssetResource) => Promise<string> {
  const environmentState = useEntity(useProvider(Environment));
  const signing = useProvider(FreshUrl, () => ({ ...EMPTY_MEDIA_URL }));
  const signingState = useEntity(signing);
  const dispatch = useDispatch();
  return async (resource) => {
    await dispatch(retryMediaUrl, signing, environmentState().EnvironmentId, resource);
    const url = signingState().Url;
    if (signingState().Failed || url === null)
      throw new Error("Reconnect to the environment and try again.");
    return url;
  };
}

export async function fetchFile(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("The file could not be loaded. Try again.");
  return response.blob();
}

// Follows downloadMedia in apps/web/src/components/media/mediaContent.ts.
export function saveBlob(blob: Blob, name: string): void {
  const held = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(held), 30_000);
  const anchor = document.createElement("a");
  anchor.href = held;
  anchor.download = name;
  anchor.click();
}

export async function downloadUrl(url: string, path: string): Promise<void> {
  saveBlob(await fetchFile(url), path.split(/[\\/]/).at(-1) || path);
}

// Follows apps/web/src/components/files/useFileDownload.ts.
/** Saves a file from the thread's folder, with a notice once that takes a moment. */
export function useFileDownload() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  return (cwd: string, file: string | Promise<string | undefined>) => {
    let notice: string | undefined;
    const timer = setTimeout(() => {
      notice = toastManager.add({ type: "loading", title: "Preparing file download…" });
    }, 300);
    const save = async () => {
      const path = await file;
      const signed =
        path === undefined ? undefined : await dispatch(signDownload, environment, cwd, path);
      if (path === undefined || signed === undefined)
        throw new Error("Reconnect to the environment and try again.");
      if ("Refused" in signed) throw new Error(signed.Refused);
      await downloadUrl(signed.Url, path);
    };
    void save()
      .finally(() => {
        clearTimeout(timer);
        if (notice !== undefined) toastManager.close(notice);
      })
      .catch((cause: unknown) =>
        toastManager.add({
          type: "error",
          title: "Could not download file",
          description: cause instanceof Error ? cause.message : "Please try again.",
        }),
      );
  };
}
