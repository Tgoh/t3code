import type { JSX } from "@solidjs/web";
import { type ComponentProps, createSignal, onSettled, Show } from "solid-js";
import { useDispatch } from "treflex-solid";

import { PanelRight } from "./icons";
import { withShortcut } from "./keybindings";
import { useNavigation } from "./navigation";
import {
  closePageTabs,
  type IPagePanel,
  maximizePagePanel,
  movePageTabs,
  resizePagePanel,
  showPageTab,
  togglePagePanel,
} from "./PagePanel";
import { RIGHT_PANEL_COLUMN, RIGHT_PANEL_MAXIMIZED, RIGHT_PANEL_SHEET } from "./RightPanelFrame";
import { RightPanelRail } from "./RightPanelRail";
import { PanelTabs } from "./RightPanelTabs";
import { panelBasis } from "./rightPanelWidth";
import { SheetBackdrop } from "./ui/Sheet";
import { Toggle } from "./ui/Toggle";
import { createMediaQuery, enterPanel, PANEL_SHEET_QUERY } from "./viewport";

interface IPanelProps {
  panel: IPagePanel;
  /** Names what the tab in front holds. */
  label: string;
  info: ComponentProps<typeof PanelTabs>["info"];
  /** What the tab in front shows. */
  children: JSX.Element;
}

/** Brings a page's hidden tabs back, from the header of its list. */
export function PagePanelToggle(props: { panel: IPagePanel; emptyTip: string }) {
  const dispatch = useDispatch();
  const navigation = useNavigation();
  return (
    <Show when={!props.panel.Open}>
      <span
        class="inline-flex shrink-0"
        data-tip={
          props.panel.FrontId === null
            ? props.emptyTip
            : withShortcut("Toggle right panel", navigation.shortcut("rightPanel.toggle"))
        }
        data-tip-side="bottom"
      >
        <Toggle
          variant="ghost"
          size="sm"
          pressed={false}
          aria-label="Toggle right panel"
          disabled={props.panel.FrontId === null}
          onClick={() => void dispatch(togglePagePanel, props.panel)}
        >
          <PanelRight class="size-4" />
        </Toggle>
      </span>
    </Show>
  );
}

function Panel(props: IPanelProps & { sheet: boolean }) {
  const dispatch = useDispatch();
  const [dragWidth, setDragWidth] = createSignal<number | null>(null);
  const half = Math.floor(window.innerWidth / 2);
  const column = () => !props.panel.Maximized && !props.sheet;
  const resized = (next: number | null) => {
    if (next === null) return setDragWidth(null);
    void dispatch(resizePagePanel, props.panel, next).finally(() => setDragWidth(null));
  };
  return (
    <aside
      ref={enterPanel}
      aria-label={props.label}
      class={
        props.panel.Maximized
          ? RIGHT_PANEL_MAXIMIZED
          : props.sheet
            ? RIGHT_PANEL_SHEET
            : RIGHT_PANEL_COLUMN
      }
      style={{
        "flex-basis": column() ? panelBasis(dragWidth() ?? props.panel.Width ?? half) : undefined,
      }}
    >
      <Show when={column()}>
        <RightPanelRail onResize={setDragWidth} onDone={resized} />
      </Show>
      <PanelTabs
        owner={props.panel.$Id}
        panel={props.panel}
        info={props.info}
        sheet={props.sheet}
        onShow={(id) => void dispatch(showPageTab, props.panel, id)}
        onClose={(ids) => void dispatch(closePageTabs, props.panel, ids)}
        onKeep={() => {}}
        onMove={(ids, targetId) => dispatch(movePageTabs, props.panel, ids, targetId)}
        onMaximize={() => void dispatch(maximizePagePanel, props.panel)}
        onHide={() => void dispatch(togglePagePanel, props.panel)}
      />
      {props.children}
    </aside>
  );
}

/** A page's list with its tabs beside it, over it as a sheet, or maximized in its place. */
export function PagePanelFrame(props: IPanelProps & { list: JSX.Element }) {
  const dispatch = useDispatch();
  const narrow = createMediaQuery(PANEL_SHEET_QUERY);
  const sheet = () => narrow() && !props.panel.Maximized;
  const [motion, setMotion] = createSignal(false);
  onSettled(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => setMotion(true)));
  });
  return (
    <div class={["relative flex h-full min-h-0", { "panel-motion": motion() }]}>
      <Show when={sheet() && props.panel.Open}>
        <SheetBackdrop
          contained
          ref={enterPanel}
          onClick={() => void dispatch(togglePagePanel, props.panel)}
        />
      </Show>
      {props.list}
      <Show when={props.panel.Open}>
        <Panel panel={props.panel} label={props.label} info={props.info} sheet={sheet()}>
          {props.children}
        </Panel>
      </Show>
    </div>
  );
}
