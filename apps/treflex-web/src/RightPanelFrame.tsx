import type { JSX } from "@solidjs/web";
import { createSignal, Errored, lazy, Loading, Match, onSettled, Show, Switch } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { FilesSurface } from "./FilesSurface";
import { PageFailed } from "./PageFailed";
import { setPreferences } from "./Preferences";
import { type ISurface, shownSurface } from "./RightPanel";
import { RightPanelRail } from "./RightPanelRail";
import { RightPanelTabs } from "./RightPanelTabs";
import { DEFAULT_PANEL_WIDTH, panelBasis } from "./rightPanelWidth";
import { SurfaceLauncher } from "./SurfaceLauncher";
import type { ISurfaceAction, ISurfaceKind } from "./surfaces";
import { closeTerminal } from "./Terminal";
import { TerminalTab } from "./TerminalPanel";
import ThreadSession, {
  hideRightPanel,
  openTerminalTab,
  panels,
  resizeRightPanel,
} from "./ThreadSession";
import { SheetBackdrop, sheetPopupVariants } from "./ui/Sheet";
import { createMediaQuery, enterPanel, PANEL_SHEET_QUERY } from "./viewport";

const AttachmentPreview = lazy(async () => ({
  default: (await import("./FilePreviewPanel")).AttachmentPreview,
}));
const BrowserPanel = lazy(() => import("./BrowserPanel"));
const DevicePanel = lazy(() => import("./DevicePanel"));
const DiffPanel = lazy(() => import("./DiffPanel"));

export const RIGHT_PANEL_COLUMN =
  "relative flex h-full min-w-0 shrink-0 flex-col border-l border-border bg-background transition-[translate,opacity] duration-(--panel-animation-duration) ease-in-out data-starting-style:translate-x-8 data-starting-style:opacity-0";

export const RIGHT_PANEL_MAXIMIZED = "relative flex h-full min-w-0 flex-1 flex-col bg-background";

export const RIGHT_PANEL_SHEET = `${sheetPopupVariants({ side: "right", surface: "right-panel" })} pr-[env(safe-area-inset-right)]`;

/** How the thread's page lays its right panel out: beside the chat, over it, or as a sheet. */
export function usePanelLayout() {
  const sessionPanels = useSelect(panels, useProvider(ThreadSession));
  const maximized = () => sessionPanels().RightPanelMaximized;
  const narrow = createMediaQuery(PANEL_SHEET_QUERY);
  return {
    open: () => sessionPanels().RightPanelOpen,
    maximized,
    sheet: () => narrow() && !maximized(),
  };
}

type IPanelLayout = ReturnType<typeof usePanelLayout>;

/** The thread's column with its right panel beside it, and the backdrop under either as a sheet. */
export function PanelRow(props: { layout: IPanelLayout; children: JSX.Element }) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const [motion, setMotion] = createSignal(false);
  // Late, so panels already open on a thread switch don't slide in again.
  onSettled(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => setMotion(true)));
  });
  const closeTopSheet = () =>
    props.layout.open()
      ? void dispatch(hideRightPanel, session)
      : void dispatch(closeTerminal, sessionState().Terminal.$Id);
  return (
    <div class={["relative flex h-full", { "panel-motion": motion() }]}>
      <Show when={props.layout.sheet() && (props.layout.open() || sessionState().Terminal.Open)}>
        <SheetBackdrop contained ref={enterPanel} onClick={closeTopSheet} />
      </Show>
      {props.children}
    </div>
  );
}

/**
 * The right panel with its tabs, launcher, files, diff, terminals, browser and devices. `children` shows
 * every other kind of tab.
 */
export function RightPanelFrame(props: {
  layout: IPanelLayout;
  actions: ISurfaceAction[];
  onAdd: (kind: ISurfaceKind) => void;
  /** The tab in front is a thread. */
  sidePane?: boolean;
  children?: JSX.Element;
}) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const shown = () => shownSurface(sessionState().Panels.Right);
  const file = () => {
    const surface: ISurface | null = shown();
    return surface?.Kind === "file" ? surface.Panel : null;
  };
  const diff = () => {
    const surface: ISurface | null = shown();
    return surface?.Kind === "diff" ? surface.Panel : null;
  };
  const terminal = () => {
    const surface: ISurface | null = shown();
    return surface?.Kind === "terminal" ? surface.Panel : null;
  };
  const browserTab = () => {
    const surface: ISurface | null = shown();
    return surface?.Kind === "browser" ? surface.TabId : null;
  };
  const device = () => {
    const surface: ISurface | null = shown();
    return surface?.Kind === "device" ? surface : null;
  };
  const [dragWidth, setDragWidth] = createSignal<number | null>(null);
  const sharesWidth = () => environmentState().Local.ClientSettings?.sharedPanelWidth ?? false;
  const keptWidth = () =>
    sharesWidth()
      ? environmentState().Local.Preferences.PanelWidth
      : sessionState().Panels.Right.Width;
  const width = () => dragWidth() ?? keptWidth() ?? DEFAULT_PANEL_WIDTH;
  const resized = (next: number | null) => {
    if (next === null) return setDragWidth(null);
    const kept = sharesWidth()
      ? dispatch(setPreferences, environment, { PanelWidth: next })
      : dispatch(resizeRightPanel, session, next);
    void kept.finally(() => setDragWidth(null));
  };
  const column = () => !props.layout.maximized() && !props.layout.sheet();
  return (
    <Show when={props.layout.open()}>
      <aside
        ref={enterPanel}
        class={
          props.layout.maximized()
            ? RIGHT_PANEL_MAXIMIZED
            : props.layout.sheet()
              ? RIGHT_PANEL_SHEET
              : RIGHT_PANEL_COLUMN
        }
        style={{ "flex-basis": column() ? panelBasis(width()) : undefined }}
        data-side-pane={props.sidePane === true ? "" : undefined}
      >
        <Show when={column()}>
          <RightPanelRail onResize={setDragWidth} onDone={resized} />
        </Show>
        <RightPanelTabs
          actions={props.actions}
          sheet={props.layout.sheet()}
          onAdd={(kind) => props.onAdd(kind)}
        />
        <Switch fallback={props.children}>
          <Match when={shown() === null}>
            <SurfaceLauncher actions={props.actions} onRun={(kind) => props.onAdd(kind)} />
          </Match>
          <Match when={shown()?.Kind === "files" || file()?.Source.Kind === "workspace"}>
            <FilesSurface surface={shown()} />
          </Match>
          <Match when={file()} keyed>
            {(panel) => <AttachmentPreview panel={panel} />}
          </Match>
          <Match when={diff()} keyed>
            {(panel) => <DiffPanel panel={panel} />}
          </Match>
          <Match when={terminal()} keyed>
            {(panel) => (
              <TerminalTab state={panel} onNew={() => void dispatch(openTerminalTab, session)} />
            )}
          </Match>
          <Match when={browserTab()} keyed>
            {(tabId) => (
              <Errored
                fallback={(error) => (
                  <PageFailed
                    name="The browser"
                    error={error()}
                    onClose={() => void dispatch(hideRightPanel, session)}
                  />
                )}
              >
                <Loading>
                  <BrowserPanel tabId={tabId} />
                </Loading>
              </Errored>
            )}
          </Match>
          <Match when={device()}>
            {(surface) => (
              <Errored
                fallback={(error) => (
                  <PageFailed
                    name="The device panel"
                    error={error()}
                    onClose={() => void dispatch(hideRightPanel, session)}
                  />
                )}
              >
                <Loading>
                  <DevicePanel surface={surface()} />
                </Loading>
              </Errored>
            )}
          </Match>
        </Switch>
      </aside>
    </Show>
  );
}
