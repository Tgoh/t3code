import { AuthTerminalOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { createEffect, createSignal, onCleanup } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment from "./Environment";
import type { ITerminalView } from "./Infrastructure/terminalSession";
import { shellLabel, TerminalShell } from "./Terminal";
import { addTerminalSelection } from "./terminalSelection";
import ThreadSession, { questionTarget } from "./ThreadSession";
import { MenuItem, MenuPopup } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { toastManager } from "./ui/toastStore";

interface IOpenMenu {
  X: number;
  Y: number;
  View: ITerminalView;
  /** What was selected when it opened, or null for nothing but blank lines. */
  Selected: string | null;
}

// Follows terminalContextMenuItems and showTerminalContextMenu in
// apps/web/src/components/ThreadTerminalDrawer.tsx.
/** The right-click menu of the shell drawn in `host`, in place of the browser's. */
export function TerminalMenu(props: {
  host: HTMLElement | undefined;
  view: ITerminalView | undefined;
}) {
  const shell = useProvider(TerminalShell);
  const shellState = useEntity(shell);
  const label = useSelect(shellLabel, shell);
  const session = useProvider(ThreadSession);
  const question = useSelect(questionTarget, session);
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const [menu, setMenu] = createSignal<IOpenMenu | null>(null);
  const canWrite = () => sessionGrantsScope(environmentState().Session, AuthTerminalOperateScope);

  // A clipboard answer is dropped once a newer menu or a pasted shortcut has overtaken it.
  let request = 0;
  const supersede = () => (request += 1);
  onCleanup(supersede);

  createEffect(
    () => [props.host, props.view] as const,
    ([host, view]) => {
      if (host === undefined || view === undefined) return;
      const onContextMenu = (event: MouseEvent) => {
        event.preventDefault();
        if (view.takesMouse(event)) return;
        supersede();
        setMenu({
          X: event.clientX,
          Y: event.clientY,
          View: view,
          Selected: view.selection() === null ? null : view.selectedText(),
        });
      };
      host.addEventListener("contextmenu", onContextMenu);
      host.addEventListener("paste", supersede, true);
      return () => {
        host.removeEventListener("contextmenu", onContextMenu);
        host.removeEventListener("paste", supersede, true);
        setMenu(null);
      };
    },
  );

  const addToChat = ({ View, Selected }: IOpenMenu) => {
    // Output can replace the selected rows, or move them, while the menu is open.
    const selection = View.selection();
    if (selection === null || View.selectedText() !== Selected) return;
    if (question() === null) {
      void dispatch(addTerminalSelection, session, shellState().TerminalId, label(), selection);
    } else {
      toastManager.add({
        type: "info",
        title: "Terminal output can't be added to a question answer.",
        description: "Answer or dismiss the question first, then add it to chat.",
      });
    }
    View.clearSelection();
    View.focus();
  };
  const copy = async ({ View, Selected }: IOpenMenu) => {
    if (Selected === null) return;
    const asked = request;
    const copied = await copyText(Selected);
    if (asked !== request) return;
    if (!copied) {
      View.print(
        "clipboard" in navigator
          ? "Failed to copy terminal selection to the clipboard."
          : "Clipboard API is unavailable while copying terminal selection.",
      );
    }
    View.focus();
  };
  const paste = async ({ View }: IOpenMenu) => {
    const asked = request;
    // Plain HTTP has no navigator.clipboard, and no other way to read it.
    if (!("clipboard" in navigator)) {
      View.print("Clipboard API is unavailable while reading terminal input.");
      return;
    }
    const text = await navigator.clipboard.readText().catch(() => null);
    if (asked !== request) return;
    if (text === null) {
      View.print("Failed to read terminal input from the clipboard.");
      return;
    }
    if (text !== "") View.paste(text);
    View.focus();
  };

  return (
    <Presence when={menu()} keyed>
      {(open) => (
        <MenuPopup
          anchor={{ X: open().X, Y: open().Y }}
          side="bottom"
          align="start"
          sideOffset={0}
          label="Terminal actions"
          onClose={() => setMenu(null)}
        >
          <MenuItem disabled={open().Selected === null} onClick={() => addToChat(open())}>
            Add to chat
          </MenuItem>
          <MenuItem disabled={open().Selected === null} onClick={() => void copy(open())}>
            Copy
          </MenuItem>
          <MenuItem disabled={!canWrite()} onClick={() => void paste(open())}>
            Paste
          </MenuItem>
          <MenuItem
            onClick={() => {
              open().View.selectAll();
              open().View.focus();
            }}
          >
            Select all
          </MenuItem>
          <MenuItem
            onClick={() => {
              open().View.scrollToBottom();
              open().View.focus();
            }}
          >
            Jump to latest
          </MenuItem>
        </MenuPopup>
      )}
    </Presence>
  );
}
