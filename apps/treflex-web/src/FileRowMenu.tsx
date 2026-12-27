import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { copyText } from "./clipboard";
import { typeIntoComposer } from "./composerFocus";
import { editorLabel, revealLabel } from "./editors";
import Environment, { editors, openInFileManager, openMode } from "./Environment";
import { useFileDownload } from "./fileDownload";
import { joinHostPath } from "./filePath";
import { isMarkdownPreviewFile } from "./filePreview";
import { openWithEditor } from "./Files";
import { EditorIcon } from "./OpenInPicker";
import { setPreferences } from "./Preferences";
import ThreadSession from "./ThreadSession";
import {
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "./ui/Menu";
import { toastManager } from "./ui/toastStore";

export interface IFileRow {
  /** The path from the tree's root. */
  Path: string;
  Folder: boolean;
}

/** Adds file mentions to the end of the message on screen. */
export function useAddToChat() {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  return (mentions: string) => {
    const text = sessionState().Draft;
    const typed = `${leadingBoundary(text, text.length)}${mentions} `;
    if (typeIntoComposer({ Text: typed, Paste: true, Bypass: false })) return;
    toastManager.add({
      type: "error",
      title: "Unable to add to chat",
      description: "The chat isn't ready to accept input right now.",
    });
  };
}

// Follows showEntryContextMenu in apps/web/src/components/files/FileBrowserPanel.tsx and
// buildFileContextMenuItems in apps/web/src/fileContextMenu.ts.
export function FileRowMenu(props: {
  row: IFileRow;
  at: { X: number; Y: number };
  root: string;
  host: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentEditors = useSelect(editors, environment);
  const environmentOpenMode = useSelect(openMode, environment);
  const dispatch = useDispatch();
  const download = useFileDownload();
  const addToChat = useAddToChat();
  const absolute = () => joinHostPath(props.root, props.row.Path);
  const mention = () => serializeComposerFileLink(props.host ? absolute() : props.row.Path);
  const installed = () =>
    environmentOpenMode() === "local-exec" ? environmentEditors().Available : [];
  const codeEditors = () => installed().filter((editor) => editor !== "file-manager");
  const reveal = () =>
    environmentOpenMode() === "local-exec" ? revealLabel(environmentState().Replica.Config) : null;
  const openWith = (editor: string, failure: string) =>
    void dispatch(openWithEditor, environment, absolute(), editor, failure);
  const copy = async (text: string, failure: string) => {
    if (await copyText(text)) return;
    toastManager.add({
      type: "error",
      title: failure,
      description: "Clipboard API unavailable.",
    });
  };
  return (
    <MenuPopup
      anchor={props.at}
      align="start"
      sideOffset={0}
      label={props.row.Path}
      onClose={props.onClose}
    >
      <Show when={!props.row.Folder}>
        <MenuItem onClick={() => props.onOpen()}>Open in new tab</MenuItem>
      </Show>
      <Show when={!props.row.Folder && isMarkdownPreviewFile(props.row.Path)}>
        <MenuItem
          onClick={() => {
            void dispatch(setPreferences, environment, { RenderMarkdown: true });
            props.onOpen();
          }}
        >
          Open preview
        </MenuItem>
      </Show>
      <Show when={installed().includes("file-manager")}>
        <MenuItem onClick={() => openWith("file-manager", "Could not open file")}>Open</MenuItem>
      </Show>
      <Show when={reveal()}>
        {(label) => (
          <MenuItem onClick={() => void dispatch(openInFileManager, environment, absolute(), true)}>
            {label()}
          </MenuItem>
        )}
      </Show>
      <Show when={codeEditors().length > 0}>
        <MenuSub>
          <MenuSubTrigger>Open with</MenuSubTrigger>
          <MenuSubPopup>
            <For each={codeEditors()}>
              {(editor) => {
                const label = editorLabel(editor, navigator.platform);
                return (
                  <MenuItem onClick={() => openWith(editor, `Could not open in ${label}`)}>
                    <EditorIcon editor={editor} />
                    <MenuItemLabel>{label}</MenuItemLabel>
                  </MenuItem>
                );
              }}
            </For>
          </MenuSubPopup>
        </MenuSub>
      </Show>
      <Show when={!props.row.Folder}>
        <MenuItem onClick={() => download(props.root, props.row.Path)}>Download</MenuItem>
      </Show>
      <MenuItem onClick={() => void copy(absolute(), "Failed to copy path")}>Copy path</MenuItem>
      <MenuItem onClick={() => void copy(mention(), "Failed to copy mention")}>
        Copy mention
      </MenuItem>
      <MenuItem onClick={() => addToChat(mention())}>Add to chat</MenuItem>
    </MenuPopup>
  );
}
