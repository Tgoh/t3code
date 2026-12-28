import { AuthPreviewOperateScope, sessionGrantsScope } from "@t3tools/contracts";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { usePanelHost } from "./ContextChip";
import Environment from "./Environment";
import { isHtmlPreviewFile, isPdfPreviewFile } from "./filePreview";
import {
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
  return {
    offered: () =>
      environmentState().Replica.Config?.environment.capabilities.serverBrowser === true &&
      sessionGrantsScope(environmentState().Session, AuthPreviewOperateScope),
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
