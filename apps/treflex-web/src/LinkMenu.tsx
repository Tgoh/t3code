import { threadPullRequestLinkMode } from "@t3tools/client-runtime/thread-pull-request-compatibility";
import { AuthOrchestrationOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { Show } from "solid-js";
import { useEntity, useProvider } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment from "./Environment";
import { useBrowserTab } from "./openInBrowser";
import { useThreadLink } from "./pullRequestLinks";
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
  /** The thread the link is in, whose panel can show it, or null outside one. */
  threadId: string | null;
  onClose: () => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const browser = useBrowserTab();
  const linkable = () => {
    const { Local, Replica, Session } = environmentState();
    if (props.threadId === null) return null;
    if (!sessionGrantsScope(Session, AuthOrchestrationOperateScope)) return null;
    const mode = threadPullRequestLinkMode(Replica.Config?.environment.capabilities);
    return mode === "unsupported" ? null : (Local.ThreadSessions[props.threadId]?.$Id ?? null);
  };
  const { linked, toggle } = useThreadLink(
    linkable,
    () => props.menu.Url,
    () => "Unable to link pull request",
  );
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
      <Show when={linked() !== null}>
        <MenuItem onClick={toggle}>{linked() ? "Unlink from thread" : "Link to thread"}</MenuItem>
      </Show>
      <Show when={props.threadId !== null && browser.offered()}>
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
