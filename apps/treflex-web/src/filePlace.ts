import { createContext, useContext } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import type { IFilesPlace } from "./RightPanel";

/** Which of a thread's panels holds the file or folder on screen. */
export const FilePlace = createContext<IFilesPlace>("Right");

/** The preference each place keeps for showing a Markdown file rendered. */
export const MARKDOWN_PREFERENCE = {
  Right: "RenderMarkdown",
  Dialog: "RenderMarkdownInDialog",
} as const satisfies Record<IFilesPlace, string>;

// Follows FileLinkOpenerContext in apps/web/src/components/files/fileLinkOpener.ts.
/** Whether a file link opens where the person chose for the chat's, rather than in the side panel. */
export const FileLinksInChat = createContext(false);

/** Where a click on a file link opens it. */
export function useFileLinkPlace(): () => IFilesPlace {
  const environmentState = useEntity(useProvider(Environment));
  const inChat = useContext(FileLinksInChat);
  return () =>
    inChat && environmentState().Local.ClientSettings?.fileLinkOpenTarget === "dialog"
      ? "Dialog"
      : "Right";
}
