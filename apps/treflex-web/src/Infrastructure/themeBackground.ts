import { request } from "@t3tools/client-runtime/rpc";
import { WS_METHODS } from "@t3tools/contracts";
import type { ResourceImplementation } from "treflex";

import { inEnvironment } from "./commandsImpl";

declare module "treflex" {
  interface ResourceTypeRegistry {
    themeBackground: {
      params: { EnvironmentId: string; ThemeId: string; Revision: string };
    };
  }
}

const VARIABLE = "--theme-background-image";
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000];

// Follows apps/web/src/themeBackground.ts.
/**
 * Gives a theme's CSS the image the server publishes beside it, while open. The image is copied
 * into a blob URL, so the signed address may expire.
 */
export const themeBackground: ResourceImplementation<"themeBackground"> = (params, r) => {
  const root = document.documentElement;
  let shown: string | null = null;
  let loading = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const fetchImage = async (): Promise<Blob> => {
    const { relativeUrl } = await inEnvironment(
      params.EnvironmentId,
      request(WS_METHODS.assetsCreateUrl, {
        resource: { _tag: "environment-theme-background", themeId: params.ThemeId },
      }),
      r.signal,
    );
    const response = await fetch(relativeUrl, { signal: r.signal });
    if (!response.ok) throw new Error(`The theme's image answered ${response.status}.`);
    const image = await response.blob();
    if (!image.type.startsWith("image/")) throw new Error("The theme's image isn't an image.");
    return image;
  };

  const load = (tries: number): void => {
    clearTimeout(timer);
    loading = true;
    fetchImage().then(
      (image) => {
        loading = false;
        if (r.signal.aborted) return;
        shown = URL.createObjectURL(image);
        root.style.setProperty(VARIABLE, `url("${shown}")`);
      },
      (error: unknown) => {
        loading = false;
        if (r.signal.aborted) return;
        const delay = RETRY_DELAYS_MS[tries];
        if (delay === undefined) console.warn("The theme's image couldn't be loaded.", error);
        else timer = setTimeout(() => load(tries + 1), delay);
      },
    );
  };

  const onOnline = () => {
    if (shown === null && !loading) load(0);
  };
  window.addEventListener("online", onOnline);
  r.signal.addEventListener("abort", () => {
    clearTimeout(timer);
    window.removeEventListener("online", onOnline);
    if (shown === null) return;
    root.style.removeProperty(VARIABLE);
    URL.revokeObjectURL(shown);
  });
  load(0);
};
