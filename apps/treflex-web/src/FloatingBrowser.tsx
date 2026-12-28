import type { JSX } from "@solidjs/web";
import { Errored, lazy, Loading, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { closeFloat } from "./Browser";
import type { IDetailsStage } from "./detailsStage";
import { PlayerFailed } from "./PageFailed";
import ThreadSession, { panels } from "./ThreadSession";

const BrowserFloat = lazy(() => import("./BrowserFloat"));
const DeviceFloat = lazy(() => import("./DeviceFloat"));

/** The browser tab or the device floating over the chat, if there is one. */
export function FloatingBrowser(props: { stage: IDetailsStage }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionPanels = useSelect(panels, session);
  return (
    <>
      <Show when={sessionPanels().FloatTabId} keyed>
        {(tabId) => (
          <Boundary>
            <BrowserFloat tabId={tabId} stage={props.stage} />
          </Boundary>
        )}
      </Show>
      <Show when={sessionPanels().FloatDeviceId} keyed>
        {(_id) => (
          <Boundary>
            <Show when={sessionState().Browser.Float?.Device}>
              {(device) => <DeviceFloat target={device()} stage={props.stage} />}
            </Show>
          </Boundary>
        )}
      </Show>
    </>
  );
}

function Boundary(props: { children: JSX.Element }) {
  const sessionState = useEntity(useProvider(ThreadSession));
  const dispatch = useDispatch();
  return (
    <Errored
      fallback={(error) => (
        <PlayerFailed
          error={error()}
          onClose={() => void dispatch(closeFloat, sessionState().Browser)}
        />
      )}
    >
      <Loading>{props.children}</Loading>
    </Errored>
  );
}
