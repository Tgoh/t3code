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
  const installed = () =>
    environmentOpenMode() === "local-exec" ? environmentEditors().Available : [];
  return {
    opens: () => installed().includes("file-manager"),
    editors: () => installed().filter((editor) => editor !== "file-manager"),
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
/** A file menu's Open, Reveal and Open with, for the browser on the server's own computer. */
export function OpenFileItems(props: { path: string }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const choices = useOpenChoices();
  const openWith = (editor: string, failure: string) =>
    void dispatch(openWithEditor, environment, props.path, editor, failure);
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
