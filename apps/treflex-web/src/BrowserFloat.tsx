import type { PreviewSessionSnapshot } from "@t3tools/contracts";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import { createSignal, Show, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Browser, { floatTab } from "./Browser";
import type { ISize } from "./browserFloatLayout";
import { BrowserPage, copyPageText, offerDownload } from "./BrowserPage";
import { NotLoaded } from "./BrowserStart";
import { createBrowserStream } from "./browserStream";
import type { IDetailsStage } from "./detailsStage";
import { canPopOut, closePopout, openPopout, poppedOut } from "./browserPopout";
import { FloatingPlayer, PillButton } from "./FloatingPlayer";
import { PictureInPicture2 } from "./icons";
import { useNavigation } from "./navigation";
import ThreadSession, { showBrowserTab } from "./ThreadSession";
import { toastManager } from "./ui/toastStore";

const UNSIZED_PAGE: ISize = { width: 1280, height: 800 };

function Player(props: { tab: PreviewSessionSnapshot; stage: IDetailsStage }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const [streamed, setStreamed] = createSignal<ISize | null>(null);

  const tabId = untrack(() => props.tab.tabId);
  const stream = createBrowserStream({
    ThreadId: untrack(sessionState).ThreadId,
    TabId: tabId,
    AppTakes: (event) => navigation.command(event) !== null,
    KeepsSize: true,
    OnViewport: ({ width, height }) =>
      setStreamed((held) =>
        held?.width === width && held.height === height ? held : { width, height },
      ),
    OnSettled: () => {},
    OnPopup: (popupId) => void dispatch(floatTab, sessionState().Browser, popupId),
    OnClipboard: (text) => void copyPageText(text),
    OnDownload: offerDownload,
  });

  const source = (): ISize => {
    const viewport = props.tab.viewport;
    return (
      streamed() ??
      (viewport === undefined || viewport._tag === "fill"
        ? UNSIZED_PAGE
        : { width: viewport.width, height: viewport.height })
    );
  };
  let page: HTMLDivElement | undefined;
  const failed = () => {
    const held = props.tab.navStatus;
    return held._tag === "LoadFailed" ? held : null;
  };
  const pdfUrl = () => {
    const held = props.tab.navStatus;
    return held._tag === "Success" ? previewPdfAssetUrl(held.url, location.origin) : null;
  };
  const isPoppedOut = () => poppedOut() === tabId;
  const togglePopout = async () => {
    if (isPoppedOut()) {
      closePopout();
      return;
    }
    try {
      await openPopout(
        { ThreadId: sessionState().ThreadId, TabId: tabId },
        page?.querySelector("canvas") ?? null,
      );
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Unable to pop out preview",
        description: error instanceof Error ? error.message : "An error occurred.",
      });
    }
  };
  return (
    <FloatingPlayer
      floatId={tabId}
      label="Floating browser preview"
      stage={props.stage}
      source={source()}
      onDock={() => void dispatch(showBrowserTab, session, tabId)}
      actions={
        <Show when={isPoppedOut() || (pdfUrl() === null && canPopOut())}>
          <PillButton
            label={isPoppedOut() ? "Close popped-out preview" : "Pop preview into separate window"}
            tip={isPoppedOut() ? "Close separate window" : "Pop into separate window"}
            on={isPoppedOut()}
            onClick={() => void togglePopout()}
          >
            <PictureInPicture2 />
          </PillButton>
        </Show>
      }
    >
      <div
        ref={(element) => {
          page = element;
        }}
        class="absolute inset-0 bg-muted"
      >
        <BrowserPage stream={stream} pdfUrl={pdfUrl()} controlBelow>
          <Show when={failed()}>
            {(status) => (
              <NotLoaded
                page={status()}
                tabId={tabId}
                onReload={() => stream.send({ type: "reload" })}
              />
            )}
          </Show>
        </BrowserPage>
      </div>
    </FloatingPlayer>
  );
}

// Follows BrowserMiniPlayer in apps/web/src/components/preview/ThreadPreviewMiniPlayer.tsx, for a
// tab whose browser runs on the server.
/** A browser tab in a small player over the chat. */
export default function BrowserFloat(props: { tabId: string; stage: IDetailsStage }) {
  const sessionState = useEntity(useProvider(ThreadSession));
  const tab = () => sessionState().Browser.Tabs[props.tabId];
  return (
    <Browser value={sessionState().Browser}>
      <Show when={tab()}>{(held) => <Player tab={held()} stage={props.stage} />}</Show>
    </Browser>
  );
}
