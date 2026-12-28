import { Errored, lazy, Loading, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { closeFloat } from "./Browser";
import type { IDetailsStage } from "./detailsStage";
import { PlayerFailed } from "./PageFailed";
import ThreadSession, { panels } from "./ThreadSession";

const BrowserFloat = lazy(() => import("./BrowserFloat"));

/** The browser tab floating over the chat, if there is one. */
export function FloatingBrowser(props: { stage: IDetailsStage }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionPanels = useSelect(panels, session);
  const dispatch = useDispatch();
  return (
    <Show when={sessionPanels().FloatTabId} keyed>
      {(tabId) => (
        <Errored
          fallback={(error) => (
            <PlayerFailed
              error={error()}
              onClose={() => void dispatch(closeFloat, sessionState().Browser)}
            />
          )}
        >
          <Loading>
            <BrowserFloat tabId={tabId} stage={props.stage} />
          </Loading>
        </Errored>
      )}
    </Show>
  );
}
