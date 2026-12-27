import { useDispatch, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { signDownload } from "./Files";
import { toastManager } from "./ui/toastStore";

export async function fetchFile(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("The file could not be loaded. Try again.");
  return response.blob();
}

// Follows downloadMedia in apps/web/src/components/media/mediaContent.ts.
export async function downloadUrl(url: string, path: string): Promise<void> {
  const held = URL.createObjectURL(await fetchFile(url));
  setTimeout(() => URL.revokeObjectURL(held), 30_000);
  const anchor = document.createElement("a");
  anchor.href = held;
  anchor.download = path.split(/[\\/]/).at(-1) || path;
  anchor.click();
}

// Follows apps/web/src/components/files/useFileDownload.ts.
/** Saves a file from the thread's folder, with a notice once that takes a moment. */
export function useFileDownload() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  return (cwd: string, path: string) => {
    let notice: string | undefined;
    const timer = setTimeout(() => {
      notice = toastManager.add({ type: "loading", title: "Preparing file download…" });
    }, 300);
    const save = async () => {
      const url = await dispatch(signDownload, environment, cwd, path);
      if (!url) throw new Error("Reconnect to the environment and try again.");
      await downloadUrl(url, path);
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
