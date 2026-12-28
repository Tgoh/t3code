import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { Show, useContext } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { copyText } from "./clipboard";
import { typeIntoComposer } from "./composerFocus";
import Environment from "./Environment";
import { useFileDownload } from "./fileDownload";
import { joinHostPath } from "./filePath";
import { FilePlace, MARKDOWN_PREFERENCE } from "./filePlace";
import { isMarkdownPreviewFile } from "./filePreview";
import { OpenFileItems } from "./OpenFileItems";
import { setPreferences } from "./Preferences";
import ThreadSession from "./ThreadSession";
import { MenuItem, MenuPopup } from "./ui/Menu";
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
  at: { X: number; Y: number; Origin: Element };
  root: string;
  host: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const download = useFileDownload();
  const addToChat = useAddToChat();
  const place = useContext(FilePlace);
  const absolute = () => joinHostPath(props.root, props.row.Path);
  const mention = () => serializeComposerFileLink(props.host ? absolute() : props.row.Path);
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
      origin={props.at.Origin}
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
            void dispatch(setPreferences, environment, { [MARKDOWN_PREFERENCE[place]]: true });
            props.onOpen();
          }}
        >
          Open preview
        </MenuItem>
      </Show>
      <OpenFileItems path={absolute()} folder={props.row.Folder} />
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
