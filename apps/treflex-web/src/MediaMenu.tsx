import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import type { JSX } from "@solidjs/web";
import { createSignal, For } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { canCopyPng, copyText } from "./clipboard";
import Environment from "./Environment";
import { saveBlob, useFreshUrl } from "./fileDownload";
import {
  copyImage,
  deniesFile,
  type IViewedMedia,
  mediaFileName,
  mediaReference,
  readMedia,
  readMediaPng,
} from "./media";
import { MenuItem, MenuItemLabel, MenuPopup } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { stackedThreadToast, toastManager } from "./ui/toastStore";

interface IMediaMenuItem {
  Label: string;
  Disabled?: boolean;
  Run: () => void;
}

const reportFailure = (title: string, cause: unknown) =>
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: cause instanceof Error ? cause.message : "The media action failed.",
    }),
  );

// Follows MediaActions in apps/web/src/components/media/MediaActions.tsx.
/** The right-click menu of an image or video: its path or address, save, copy and open. */
export function useMediaMenu(media: () => IViewedMedia & { Src: string | null }) {
  const environmentState = useEntity(useProvider(Environment));
  const freshUrl = useFreshUrl();
  const [at, setAt] = createSignal<{ X: number; Y: number; Origin: Element } | null>(null);

  const url = async () => {
    const { Source, Src } = media();
    if ("Resource" in Source) return freshUrl(Source.Resource);
    if (Src === null) throw new Error("This media is unavailable. Try reopening the preview.");
    return Src;
  };
  const working = async (title: string, failure: string, work: () => Promise<void>) => {
    const notice = toastManager.add({ type: "loading", title });
    try {
      await work();
    } catch (cause) {
      reportFailure(failure, cause);
    } finally {
      toastManager.close(notice);
    }
  };
  const copy = async (text: string, failure: string) => {
    if (!(await copyText(text))) reportFailure(failure, new Error("Clipboard API unavailable."));
  };

  const items = (): IMediaMenuItem[] => {
    const held = media();
    const { Kind: kind, Source, Open } = held;
    const reference = mediaReference(held);
    const denied = "Resource" in Source && deniesFile(Source.Resource, environmentState().Session);
    const unavailable = denied || (held.Src === null && "Direct" in Source);
    const found: IMediaMenuItem[] = [];
    if (reference?.kind === "file") {
      const { path, relativePath } = reference;
      found.push({
        Label: "Copy full path",
        Run: () => void copy(formatFilePathForClipboard(path, path), "Could not copy full path"),
      });
      if (relativePath)
        found.push({
          Label: "Copy relative path",
          Run: () =>
            void copy(
              formatFilePathForClipboard(relativePath, path),
              "Could not copy relative path",
            ),
        });
    } else if (reference !== undefined)
      found.push({
        Label: "Copy URL",
        Run: () => void copy(reference.url, "Could not copy url"),
      });
    if (Open !== undefined)
      found.push({ Label: "Open in file viewer", Disabled: denied, Run: Open });
    found.push({
      Label: `Save ${kind}`,
      Disabled: unavailable,
      Run: () =>
        void working(`Preparing ${kind} download…`, `Could not save ${kind}`, async () =>
          saveBlob(await readMedia(await url()), mediaFileName(held)),
        ),
    });
    if (kind === "image")
      found.push({
        Label: "Copy image",
        Disabled: unavailable || !canCopyPng(),
        Run: () =>
          void working("Copying image…", "Could not copy image", () =>
            copyImage(async () => readMediaPng(await url())),
          ),
      });
    return found;
  };

  const show = (event: MouseEvent & { readonly currentTarget: Element }) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    const Origin = event.currentTarget;
    if (event.clientX === 0 && event.clientY === 0) {
      const bounds = Origin.getBoundingClientRect();
      setAt({ X: bounds.left, Y: bounds.bottom, Origin });
    } else setAt({ X: event.clientX, Y: event.clientY, Origin });
  };
  return {
    show,
    tip: () => {
      const reference = mediaReference(media());
      return reference === undefined
        ? media().Name
        : reference.kind === "file"
          ? reference.path
          : reference.url;
    },
    popup: (): JSX.Element => (
      <Presence when={at()} keyed>
        {(place) => (
          <MenuPopup
            anchor={place()}
            origin={place().Origin}
            side="bottom"
            align="start"
            sideOffset={0}
            label={`Options for ${media().Name || media().Kind}`}
            onClose={() => setAt(null)}
          >
            <For each={items()}>
              {(item) => (
                <MenuItem
                  disabled={item.Disabled === true}
                  onClick={() => {
                    setAt(null);
                    item.Run();
                  }}
                >
                  <MenuItemLabel>{item.Label}</MenuItemLabel>
                </MenuItem>
              )}
            </For>
          </MenuPopup>
        )}
      </Presence>
    ),
  };
}
