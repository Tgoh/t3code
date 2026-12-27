import type { ProjectScript } from "@t3tools/contracts";
import { createMemo, createSignal, Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import type { IThreadMenuItem } from "./HeaderActions";
import { useNavigation } from "./navigation";
import { detailsLayout } from "./threadDetailsLayout";
import { DetailsSurface, ThreadDetailsCard } from "./ThreadDetailsPanel";
import ThreadSession, {
  closeDetailsPopover,
  fitDetails,
  panels,
  projectId,
  toggleDetails,
} from "./ThreadSession";

const NO_SCRIPTS: readonly ProjectScript[] = [];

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
  const open = () => environmentState().Local.Preferences.DetailsOpen;
  const layoutOf = (at: { Width: number; Height: number }) =>
    detailsLayout({ ...at, Padding: 48, MaxChatWidth: 736, Open: open() });
  const layout = createMemo(() => layoutOf(size()));
  const inline = () => layout().Inline && open();
  const shown = () => inline() || sessionState().Panels.Details.Popover;
  return {
    anchor,
    setAnchor,
    inline: () => layout().Inline,
    shown,
    height: () => Math.max(0, size().Height - (layout().Inline ? 24 : 52)),
    stageClass: () => ({ "with-details": inline() }),
    stageStyle: () => ({
      "--details-shift": `${layout().Shift}px`,
      "--details-lane": layout().LaneWidth === null ? undefined : `${layout().LaneWidth}px`,
    }),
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
  const sessionProjectId = useSelect(projectId, session);
  const sessionPanels = useSelect(panels, session);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const scripts = () =>
    environmentState().Replica.Shell.Projects[sessionProjectId() ?? ""]?.scripts ?? NO_SCRIPTS;
  return (
    <Show when={sessionState().Details} keyed>
      {(details) => (
        <DetailsSurface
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
            scripts={scripts()}
            running={props.running}
            shown={props.stage.shown()}
            height={props.stage.height()}
          />
        </DetailsSurface>
      )}
    </Show>
  );
}
