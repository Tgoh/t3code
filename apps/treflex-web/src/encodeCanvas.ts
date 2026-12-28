import {
  type EncodeCanvas,
  encodeCanvasOnThisThread,
  type ImageWorkerResponse,
  type ImageWorkerTask,
  startImageWorker,
} from "./stockFiles";

/** The encoded image, or `undefined` when no worker could make one. */
async function encodeInWorker(
  canvas: OffscreenCanvas,
  options: { colorSpace: PredefinedColorSpace; quality: number; mimeType: string },
): Promise<Blob | null | undefined> {
  let worker: Worker;
  try {
    worker = startImageWorker();
  } catch {
    return undefined;
  }
  try {
    const bitmap = await createImageBitmap(canvas);
    const task: ImageWorkerTask = { kind: "encode", bitmap, ...options };
    const response = await new Promise<ImageWorkerResponse | null>((resolve) => {
      worker.addEventListener("message", (event: MessageEvent<ImageWorkerResponse>) =>
        resolve(event.data),
      );
      worker.addEventListener("error", () => resolve(null));
      worker.postMessage({ id: 0, task }, [bitmap]);
    });
    return response !== null && "value" in response ? (response.value as Blob | null) : undefined;
  } finally {
    worker.terminate();
  }
}

// Follows encodeCanvas in apps/web/src/lib/imageCompression.ts. vite.config.ts and tsconfig.json
// give this file to stock's tablePng.ts in place of that one, which loads React.
export const encodeCanvas: EncodeCanvas = async (canvas, colorSpace, quality, mimeType) => {
  if (typeof OffscreenCanvas === "function" && canvas instanceof OffscreenCanvas) {
    const encoded = await encodeInWorker(canvas, { colorSpace, quality, mimeType });
    if (encoded !== undefined) return encoded;
  }
  return encodeCanvasOnThisThread(canvas, colorSpace, quality, mimeType);
};
