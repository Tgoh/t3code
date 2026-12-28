import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { useOpenInPanel } from "./ContextChip";
import Environment from "./Environment";
import { FileLinksInChat, FilePlace } from "./filePlace";
import { isMarkdownPreviewFile } from "./filePreview";
import { FilesSurface } from "./FilesSurface";
import { PanelRight } from "./icons";
import { setPreferences } from "./Preferences";
import { surfaceOf } from "./RightPanel";
import ThreadSession, { closeFileDialog } from "./ThreadSession";
import { Button } from "./ui/Button";
import { Dialog, DialogPopup, DialogTitle } from "./ui/Dialog";
import { Presence } from "./ui/Presence";

// Follows FilePreviewDialogHost in apps/web/src/components/files/FilePreviewDialog.tsx.
/** The file a link in the chat opened over the thread. */
export function FileDialogHost() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const openInPanel = useOpenInPanel();
  const dialog = () => sessionState().Panels.Dialog;
  const surface = () => surfaceOf(dialog(), dialog().FrontId);
  const file = () => {
    const held = surface();
    return held?.Kind === "file" && held.Panel.Source.Kind === "workspace"
      ? { Path: held.Panel.Source.Path, Line: held.Panel.RevealLine }
      : null;
  };
  const moveToPanel = () => {
    const held = file();
    if (held === null) return;
    // The panel remembers its own Markdown view; keep the one being read.
    if (held.Line === null && isMarkdownPreviewFile(held.Path))
      void dispatch(setPreferences, environment, {
        RenderMarkdown: environmentState().Local.Preferences.RenderMarkdownInDialog,
      });
    openInPanel(held.Path, held.Line);
  };
  return (
    <Presence when={dialog().Open}>
      {() => (
        <Dialog onClose={() => void dispatch(closeFileDialog, session)}>
          <DialogPopup
            size="5xl"
            class="h-[min(85dvh,56rem)] overflow-hidden"
            closeButtonSize="icon-xs"
            returnsFocusQuietly
          >
            <DialogTitle class="sr-only" dir="ltr">
              {file()?.Path}
            </DialogTitle>
            <div class="flex shrink-0 justify-end py-2 pe-10">
              <Button variant="ghost" size="xs" onClick={moveToPanel}>
                <PanelRight />
                Open in panel
              </Button>
            </div>
            <FilePlace value="Dialog">
              <FileLinksInChat value={true}>
                <FilesSurface surface={surface()} />
              </FileLinksInChat>
            </FilePlace>
          </DialogPopup>
        </Dialog>
      )}
    </Presence>
  );
}
