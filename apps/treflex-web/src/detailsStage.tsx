import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { createMemo, createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import type { IThreadMenuItem } from "./HeaderActions";
import { useNavigation } from "./navigation";
import { detailsLayout, type IChatLane, maxPreviewWidth } from "./threadDetailsLayout";
import { DetailsSurface, ThreadDetailsCard } from "./ThreadDetailsPanel";
import ThreadSession, {
  closeDetailsPopover,
  fitDetails,
  panels,
  toggleDetails,
} from "./ThreadSession";

/** Where the details card sits on a chat stage, and how the chat makes room for it. */
export function createDetailsStage() {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const sessionPanels = useSelect(panels, session);
  const [size, setSize] = createSignal({ Width: 0, Height: 0 });
  const [anchor, setAnchor] = createSignal<HTMLElement>();
  const [card, setCard] = createSignal<HTMLElement>();
  const [reflow, setReflow] = createSignal<{ Lane: () => IChatLane } | null>(null);
  const open = () => environmentState().Local.Preferences.DetailsOpen;
  const settings = () => environmentState().Local.ClientSettings ?? DEFAULT_CLIENT_SETTINGS;
  const fontSize = () => settings().fontSizeInterface;
  const layoutOf = (at: { Width: number; Height: number }) =>
    detailsLayout({
      ...at,
      FontSize: fontSize(),
      ChatWidth: settings().chatWidth,
      PreviewWidth: settings().htmlPreviewWidth,
      Open: open(),
    });
  const layout = createMemo(() => layoutOf(size()));
  const inline = () => layout().Inline && open();
  const shown = () => inline() || sessionState().Panels.Details.Popover;
  /** The find bar and the gap under it, which the pinned card moves down by. */
  const findHeight = () => (sessionState().Find === undefined ? 0 : 3 * fontSize());
  return {
    fontSize,
    maxPreviewWidth: () =>
      maxPreviewWidth(settings().htmlPreviewWidth, settings().chatWidth, fontSize()),
    anchor,
    setAnchor,
    card,
    setCard,
    /** Has the chat make room for a floating player as well as the card. */
    setReflow,
    inline: () => layout().Inline,
    shown,
    height: () => Math.max(0, size().Height - (layout().Inline ? 24 + findHeight() : 52)),
    stageClass: () => ({ "with-details": inline() || reflow() !== null }),
    stageStyle: () => {
      const { Shift, LaneWidth, Preview } = reflow()?.Lane() ?? layout();
      return {
        "--html-preview-lane-offset": Preview === null ? undefined : `${Preview.Offset}px`,
        "--html-preview-lane-width": Preview === null ? undefined : `${Preview.Width}px`,
        "--details-shift": `${Shift}px`,
        "--details-lane": LaneWidth === null ? undefined : `${LaneWidth}px`,
        "--find-height": `${findHeight()}px`,
      };
    },
    // The session toggles the card by whether it fits, which only the stage can measure.
    measure: (at: { Width: number; Height: number }) => {
      setSize(at);
      const fits = layoutOf(at).Inline;
      if (fits !== sessionState().Panels.Details.Fits) void dispatch(fitDetails, session, fits);
    },
    menuItems: (): IThreadMenuItem[] =>
      sessionPanels().Details
        ? [
            {
              Label: "Details",
              On: shown(),
              Shortcut: navigation.shortcut("threadPanel.toggle"),
              Run: () => void dispatch(toggleDetails, session),
            },
          ]
        : [],
  };
}

export type IDetailsStage = ReturnType<typeof createDetailsStage>;

export function StageDetails(props: {
  stage: IDetailsStage;
  branch: string | null;
  running: boolean;
}) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const sessionPanels = useSelect(panels, session);
  const dispatch = useDispatch();
  return (
    <Show when={sessionState().Details} keyed>
      {(details) => (
        <DetailsSurface
          cardRef={props.stage.setCard}
          inline={props.stage.inline()}
          shown={props.stage.shown()}
          covered={sessionPanels().RightPanelMaximized}
          anchor={props.stage.anchor()}
          onDismiss={() => dispatch(closeDetailsPopover, session)}
        >
          <ThreadDetailsCard
            state={sessionState().Git}
            details={details}
            branch={props.branch}
            running={props.running}
            shown={props.stage.shown()}
            height={props.stage.height()}
          />
        </DetailsSurface>
      )}
    </Show>
  );
}
