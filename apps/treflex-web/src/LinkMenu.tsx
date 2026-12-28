import { Show } from "solid-js";

import { copyText } from "./clipboard";
import { useBrowserTab } from "./openInBrowser";
import { MenuItem, MenuPopup } from "./ui/Menu";
import { stackedThreadToast, toastManager } from "./ui/toastStore";

export interface ILinkMenu {
  Url: string;
  X: number;
  Y: number;
  Origin: Element;
}

// Follows showExternalLinkContextMenu in apps/web/src/components/chat/externalLinkContextMenu.ts.
/** The menu of a web link in a message or file. */
export function LinkMenu(props: {
  menu: ILinkMenu;
  /** The link is in a thread, whose panel can show it. */
  inThread: boolean;
  onClose: () => void;
}) {
  const browser = useBrowserTab();
  const copy = async () => {
    if (await copyText(props.menu.Url)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: "Failed to copy link",
        description: "Clipboard API unavailable.",
      }),
    );
  };
  return (
    <MenuPopup
      anchor={{ X: props.menu.X, Y: props.menu.Y }}
      origin={props.menu.Origin}
      side="bottom"
      align="start"
      sideOffset={0}
      label="Link options"
      onClose={() => props.onClose()}
    >
      <Show when={props.inThread && browser.offered()}>
        <MenuItem onClick={() => browser.openLink(props.menu.Url)}>
          Open in integrated browser
        </MenuItem>
      </Show>
      <MenuItem onClick={() => window.open(props.menu.Url, "_blank", "noopener,noreferrer")}>
        Open in system browser
      </MenuItem>
      <MenuItem onClick={() => void copy()}>Copy Link</MenuItem>
    </MenuPopup>
  );
}
