import {
  mediaFileReference,
  type MediaReference,
  mediaReferenceFileName,
  mediaUrlReference,
} from "@t3tools/client-runtime/media-reference";
import {
  type AssetResource,
  AuthFilesystemReadScope,
  sessionGrantsScope,
  type SessionGrantInput,
  SOURCE_CONTROL_MEDIA_ASSET,
} from "@t3tools/contracts";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";

import { fetchFile } from "./fileDownload";

// Follows MediaActions.tsx and mediaContent.ts in apps/web/src/components/media.

export interface IViewedMedia {
  Kind: "image" | "video";
  /** Names a file whose source doesn't. */
  Name: string;
  Source: { Direct: string } | { Resource: AssetResource };
  /** The thread's folder, which a file's relative path is from. */
  Root?: string | undefined;
  /** Opens the file in the right panel. */
  Open?: (() => void) | undefined;
}

export interface IGalleryItem extends IViewedMedia {
  Src: string | null;
  MimeType?: string | undefined;
  Failed?: boolean | undefined;
  /** Why it failed, where the user can do something about it. */
  Detail?: string | undefined;
  /** Whether the viewer can offer it to the thread's message. */
  Attach?: boolean | undefined;
  Retry?: (() => void) | undefined;
  /** Its URL didn't load; without this, that's final. */
  SourceError?: (() => void) | undefined;
}

export function mediaReference({ Source, Root }: IViewedMedia): MediaReference | undefined {
  if ("Direct" in Source) return mediaUrlReference(Source.Direct);
  const { Resource: resource } = Source;
  if (resource._tag === "media-file" || resource._tag === "draft-workspace-file")
    return mediaFileReference(resource.path, Root);
  if (resource._tag === "workspace-file" && Root !== undefined)
    return mediaFileReference(`${Root.replace(/[\\/]+$/, "")}/${resource.path}`, Root);
  return resource._tag === SOURCE_CONTROL_MEDIA_ASSET ? mediaUrlReference(resource.url) : undefined;
}

export function mediaFileName(media: IViewedMedia): string {
  const reference = mediaReference(media);
  return (reference && mediaReferenceFileName(reference)) || media.Name || media.Kind;
}

// Follows blockedAssetUrlState in packages/client-runtime/src/state/assets.ts.
/** Whether this connection was paired without the right to read the host's files. */
export const deniesFile = (resource: AssetResource, session: SessionGrantInput): boolean =>
  (resource._tag === "workspace-file" ||
    resource._tag === "media-file" ||
    resource._tag === "draft-workspace-file") &&
  !sessionGrantsScope(session, AuthFilesystemReadScope);

export const PAIR_AGAIN =
  "This connection cannot read host files. Pair again with a new link to view it.";

export async function readMedia(url: string): Promise<Blob> {
  const blob = await fetchFile(url).catch((cause: unknown) => {
    // What fetch throws for a refused or dropped request.
    if (!(cause instanceof TypeError)) throw cause;
    throw new Error(
      "The file could not be fetched. The host may block browser access (CORS), or the connection may be unavailable.",
    );
  });
  if (blob.type.split(";", 1)[0] === "text/html")
    throw new Error("This link returned a web page instead of media. Open the original URL.");
  return blob;
}

const MAX_PNG_PIXELS = 64_000_000;

export async function readMediaPng(url: string): Promise<Blob> {
  const blob = await readMedia(url);
  if (blob.type.split(";", 1)[0] === "image/png") return blob;
  const held = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = held;
    await image.decode().catch(() => {
      throw new Error(
        "The browser could not decode this image for copying. Try saving it instead.",
      );
    });
    const { naturalWidth: width, naturalHeight: height } = image;
    if (width <= 0 || height <= 0 || width * height > MAX_PNG_PIXELS)
      throw new Error(
        "This image is too large or has no usable dimensions. Try saving it instead.",
      );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("Image copying is unavailable in this browser.");
    context.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (png) =>
          png === null
            ? reject(new Error("The image could not be converted to PNG."))
            : resolve(png),
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(held);
  }
}

/** Call it straight from a press: Safari refuses a write that starts after an await. */
export async function copyImage(read: () => Promise<Blob>): Promise<void> {
  const png = read();
  // The write's own failure comes first where the clipboard refuses before reading the image.
  void png.catch(() => undefined);
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  } catch (cause) {
    await png;
    throw cause;
  }
}

// Follows apps/web/src/components/chat/markdownImageGallery.ts.
const galleryItems = new WeakMap<Element, () => IGalleryItem>();

/** Lets the images beside this one lead to it in the enlarged view. */
export const holdGalleryItem = (image: Element, read: () => IGalleryItem) =>
  void galleryItems.set(image, read);

export interface IGallery {
  Items: readonly (() => IGalleryItem)[];
  Index: number;
}

/** The images shown with `image`: those in its gallery, or in its message. */
export function galleryOf(image: Element, selected: () => IGalleryItem): IGallery {
  const scope = image.closest("[data-image-gallery]") ?? image.closest(".chat-markdown");
  const items: (() => IGalleryItem)[] = [];
  let index = -1;
  for (const other of scope?.querySelectorAll("img") ?? []) {
    const read = galleryItems.get(other);
    if (other === image) {
      index = items.length;
      items.push(selected);
      continue;
    }
    if (read === undefined) continue;
    const link = other.closest("a");
    if (link === null) {
      items.push(read);
      continue;
    }
    const href = link.getAttribute("href") ?? "";
    if (mediaKindFromPath(href) !== "image") continue;
    items.push(
      mediaUrlReference(href) === undefined
        ? read
        : () => ({ Kind: "image", Name: read().Name, Src: href, Source: { Direct: href } }),
    );
  }
  return index < 0 ? { Items: [selected], Index: 0 } : { Items: items, Index: index };
}
