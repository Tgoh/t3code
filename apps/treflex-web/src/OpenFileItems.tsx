import type { EditorId } from "@t3tools/contracts";
import { For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { editorLabel, revealLabel } from "./editors";
import Environment, { editors, openInFileManager, openMode } from "./Environment";
import { openWithEditor } from "./Files";
import { EditorIcon } from "./OpenInPicker";
import { MenuItem, MenuItemLabel, MenuSub, MenuSubPopup, MenuSubTrigger } from "./ui/Menu";

function useOpenChoices() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentEditors = useSelect(editors, environment);
  const environmentOpenMode = useSelect(openMode, environment);
  const usable = () =>
    environmentOpenMode() === "remote-unavailable" ? [] : environmentEditors().Available;
  return {
    opens: () => usable().includes("file-manager"),
    editors: () => usable().filter((editor) => editor !== "file-manager"),
    reveal: () =>
      environmentOpenMode() === "local-exec"
        ? revealLabel(environmentState().Replica.Config)
        : null,
  };
}

/** Whether `OpenFileItems` has any item to draw here. */
export function useCanOpenFiles(): () => boolean {
  const choices = useOpenChoices();
  return () => choices.opens() || choices.reveal() !== null || choices.editors().length > 0;
}

// Follows buildFileContextMenuItems in apps/web/src/fileContextMenu.ts.
/**
 * A file menu's Open, Reveal and Open with. A browser on another computer has only Open with, for
 * the editors a link opens there.
 */
export function OpenFileItems(props: { path: string; folder?: boolean }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const choices = useOpenChoices();
  const openWith = (editor: EditorId, failure: string) =>
    void dispatch(openWithEditor, environment, props.path, editor, failure, props.folder === true);
  return (
    <>
      <Show when={choices.opens()}>
        <MenuItem onClick={() => openWith("file-manager", "Could not open file")}>Open</MenuItem>
      </Show>
      <Show when={choices.reveal()}>
        {(label) => (
          <MenuItem onClick={() => void dispatch(openInFileManager, environment, props.path, true)}>
            {label()}
          </MenuItem>
        )}
      </Show>
      <Show when={choices.editors().length > 0}>
        <MenuSub>
          <MenuSubTrigger>Open with</MenuSubTrigger>
          <MenuSubPopup>
            <For each={choices.editors()}>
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
    </>
  );
}
