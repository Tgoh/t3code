import { Dynamic } from "@solidjs/web";
import type { EditorId } from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { editorIcon } from "./editorIcons";
import { editorLabel } from "./editors";
import Environment, { editors, openInFileManager, openMode, preferEditor } from "./Environment";
import { openWithEditor } from "./Files";
import { ChevronDown, Folder, SquareArrowOutUpRight } from "./icons";
import { setPreferences } from "./Preferences";
import { editorUnavailableReason, remoteOpenHint } from "./remoteOpen";
import { Button } from "./ui/Button";
import { MenuItem, MenuItemLabel, MenuPopup, openMenuFromKeys } from "./ui/Menu";
import { Presence } from "./ui/Presence";

export function EditorIcon(props: { editor: string }) {
  return (
    <Show when={editorIcon(props.editor, navigator.platform)} fallback={<Folder />}>
      {(icon) => <Dynamic component={icon()} class="brand-icon" />}
    </Show>
  );
}

/** An editor menu's last line while no editor link was opened from this browser yet. */
export function EditorLinkHint() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentOpenMode = useSelect(openMode, environment);
  return (
    <Show
      when={
        environmentOpenMode() === "remote-links" &&
        !environmentState().Local.Preferences.EditorLinkOpened
      }
    >
      <MenuItem disabled>{remoteOpenHint(environmentState().Label)}</MenuItem>
    </Show>
  );
}

// Follows OpenInPicker in apps/web/src/components/chat/OpenInPicker.tsx, as the Files header has it.
export function OpenInPicker(props: {
  path: string;
  folder: boolean;
  /** A file manager opens a folder and shows a file in its own; null for a path not yet known. */
  fileManager: "open" | "reveal" | null;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentEditors = useSelect(editors, environment);
  const environmentOpenMode = useSelect(openMode, environment);
  const dispatch = useDispatch();
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  const unavailable = () =>
    editorUnavailableReason(
      environmentOpenMode(),
      environmentState().Label,
      environmentEditors().Available,
    );
  const cannotOpen = (editor: EditorId | null) =>
    editor === null || (editor === "file-manager" && props.fileManager === null);
  const preferred = () => (unavailable() === null ? environmentEditors().Preferred : null);
  const open = (editor: EditorId) => {
    if (editor === "file-manager" && props.fileManager === "reveal") {
      void dispatch(openInFileManager, environment, props.path, true);
      return;
    }
    const failure = "Unable to open file";
    void dispatch(openWithEditor, environment, props.path, editor, failure, props.folder);
    if (environmentOpenMode() === "remote-links")
      void dispatch(setPreferences, environment, { EditorLinkOpened: true });
  };
  return (
    <div role="group" aria-label="Open in editor" class="flex w-fit shrink-0">
      <Button
        variant="outline"
        size="xs"
        class="rounded-e-none! border-e-0! before:rounded-e-none! pointer-coarse:after:min-w-0!"
        aria-label="Open file in preferred editor"
        data-tip={unavailable() ?? "Open file in preferred editor"}
        disabled={cannotOpen(preferred())}
        onClick={() => {
          const editor = preferred();
          if (editor !== null) open(editor);
        }}
      >
        <Show when={preferred()} fallback={<SquareArrowOutUpRight class="size-3.5" />}>
          {(editor) => <EditorIcon editor={editor()} />}
        </Show>
      </Button>
      <span aria-hidden="true" class="w-px bg-input" />
      <Button
        variant="outline"
        size="icon-xs"
        class="rounded-s-none! border-s-0! before:rounded-s-none! pointer-coarse:after:min-w-0!"
        aria-label="Choose editor"
        aria-haspopup="menu"
        aria-expanded={menu() === null ? "false" : "true"}
        data-tip="Choose editor"
        onClick={(event) => setMenu(menu() === null ? event.currentTarget : null)}
        onKeyDown={(event) => openMenuFromKeys(event, () => setMenu(event.currentTarget))}
      >
        <ChevronDown class="size-4" />
      </Button>
      <Presence when={menu()} keyed>
        {(anchor) => (
          <MenuPopup anchor={anchor()} align="end" onClose={() => setMenu(null)}>
            <Show
              when={unavailable() === null}
              fallback={
                <MenuItem disabled>
                  <MenuItemLabel>{unavailable()}</MenuItemLabel>
                </MenuItem>
              }
            >
              <For
                each={environmentEditors().Available}
                fallback={
                  <MenuItem disabled>
                    <MenuItemLabel>No installed editors found</MenuItemLabel>
                  </MenuItem>
                }
              >
                {(editor) => (
                  <MenuItem onClick={() => void dispatch(preferEditor, environment, editor)}>
                    <EditorIcon editor={editor} />
                    <MenuItemLabel>{editorLabel(editor, navigator.platform)}</MenuItemLabel>
                  </MenuItem>
                )}
              </For>
              <EditorLinkHint />
            </Show>
          </MenuPopup>
        )}
      </Presence>
    </div>
  );
}
