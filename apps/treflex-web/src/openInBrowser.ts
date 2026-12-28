import { AuthPreviewOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { isWebUrl } from "@t3tools/shared/url";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { usePanelHost } from "./ContextChip";
import Environment from "./Environment";
import { isHtmlPreviewFile, isPdfPreviewFile } from "./filePreview";
import {
  followLinkInBrowserTab,
  type IBrowserFile,
  openFileInBrowserTab,
  openLinkInBrowserTab,
  openServerInBrowserTab,
} from "./ThreadSession";

export const opensInBrowser = (path: string) => isHtmlPreviewFile(path) || isPdfPreviewFile(path);

/** Opens things in a browser tab of the selected thread, whose panel shows it. */
export function useBrowserTab() {
  const environmentState = useEntity(useProvider(Environment));
  const dispatch = useDispatch();
  const withHost = usePanelHost();
  const offered = () =>
    environmentState().Replica.Config?.environment.capabilities.serverBrowser === true &&
    sessionGrantsScope(environmentState().Session, AuthPreviewOperateScope);
  return {
    offered,
    // Follows resolveLinkTarget in apps/web/src/browser/browserLinkTarget.ts, less the held keys.
    /** Whether a plain click on this link opens it here, as the "Open links in" setting says. */
    takesLink: (url: string) =>
      environmentState().Local.ClientSettings?.browserLinkTarget === "app" &&
      offered() &&
      isWebUrl(url),
    /** Opens a clicked link, or runs `fallback` when the server can't show it. */
    followLink: (url: string, fallback: () => void) =>
      withHost((sessionId) => {
        void dispatch(followLinkInBrowserTab, sessionId, url).then((opened) => {
          if (!opened) fallback();
        });
      }),
    openServer: (url: string) =>
      withHost((sessionId) => void dispatch(openServerInBrowserTab, sessionId, url)),
    openLink: (url: string) =>
      withHost((sessionId) => void dispatch(openLinkInBrowserTab, sessionId, url)),
    openFile: (file: IBrowserFile) =>
      withHost(
        (sessionId) => void dispatch(openFileInBrowserTab, sessionId, file, location.origin),
      ),
  };
}
