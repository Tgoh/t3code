// Follows apps/web/src/components/device/DeviceDuoControls.tsx, DeviceAndroidFoldControls.tsx and
// DeviceDuoGlyph.tsx.
import type { JSX } from "@solidjs/web";
import {
  type DuoCommand,
  duoFoldState,
  duoHoldOrientation,
  type DuoPose,
} from "@t3tools/client-runtime/device/duo-control";
import type { DeviceScreenSize } from "@t3tools/client-runtime/device/stream";
import { createSignal, Match, Show, Switch } from "solid-js";

import type { IAndroidFold } from "./deviceFold";
import type { IDeviceStream } from "./deviceStream";
import type { IDeviceView } from "./deviceView";
import { Button } from "./ui/Button";

const STANCES = {
  laptop:
    "M2.7351 12.9857 L15.8128 11.4159 L14.4114 3.3787 C14.1943 2.134 13.1275 1.2319 12.0283 1.3639 L2.9308 2.4559 C1.8317 2.5879 1.1167 3.7038 1.3337 4.9485 L2.7351 12.9857 Z M2.7351 12.9857 L15.8128 11.4159 L19.9103 12.8914 C20.5449 13.1199 20.1683 13.4121 19.0692 13.5441 L9.9717 14.6361 C8.8725 14.7681 7.4672 14.6898 6.8326 14.4612 L2.7351 12.9857 Z",
  tent: "M3.2522 2.7267 L18.7478 1.4816 L16.696 9.7017 C16.3782 10.9748 15.0649 12.0915 13.7626 12.1962 L2.983 13.0623 C1.6807 13.167 0.8826 12.2199 1.2004 10.9468 L3.2522 2.7267 Z M3.2522 2.7267 L18.7478 1.4816 L20.7996 10.6909 C21.1174 12.1172 20.3193 13.3581 19.017 13.4628 L8.2374 14.3289 C6.9351 14.4336 5.6218 13.3623 5.304 11.936 L3.2522 2.7267 Z",
} as const;

/** Whichever folding controls the device on screen has, under the rail's own buttons. */
export function DeviceFoldControls(props: { stream: IDeviceStream; view: IDeviceView }) {
  const duoScreen = () => {
    const { Screen: screen } = props.stream.state();
    return props.view.duo && props.view.phone() && screen?.supportsHingeAngle ? screen : null;
  };
  const fold = () => (props.view.fold?.fold()?.Supported === true ? props.view.fold : null);
  return (
    <>
      <Show when={fold()}>
        {(held) => (
          <AndroidFoldControls
            fold={held()}
            enabled={props.stream.state().Status === "streaming"}
          />
        )}
      </Show>
      <Show when={duoScreen()}>
        {(screen) => <DuoControls screen={screen()} stream={props.stream} view={props.view} />}
      </Show>
    </>
  );
}

function AndroidFoldControls(props: { fold: IAndroidFold; enabled: boolean }) {
  const posture = () => props.fold.fold()?.Posture;
  const locked = () => props.fold.pending() || !props.enabled;
  return (
    <div aria-label="Android fold controls" class="flex flex-col items-center gap-2">
      <PoseGroup>
        <PoseButton
          label="Fold device"
          pressed={posture() === "closed"}
          disabled={locked()}
          onClick={() => void props.fold.change("closed")}
        >
          <PoseGlyph pose="closed" />
        </PoseButton>
        <PoseButton
          label="Unfold device"
          pressed={posture() === "opened"}
          disabled={locked()}
          onClick={() => void props.fold.change("opened")}
        >
          <PoseGlyph pose="open" />
        </PoseButton>
      </PoseGroup>
      <PoseError message={props.fold.error()} />
    </div>
  );
}

function DuoControls(props: {
  screen: DeviceScreenSize;
  stream: IDeviceStream;
  view: IDeviceView;
}) {
  const control = () => props.stream.state().DuoControl;
  const enabled = () => props.stream.state().InputConnected;
  const held = () => duoFoldState(props.screen);
  // A screen part way through a fold doesn't say how the phone is held, so the last one that did
  // counts.
  const [settledVertical] = createSignal<boolean>((before) => {
    const { settled, phoneVertical } = held();
    return settled || before === undefined ? phoneVertical : before;
  });
  const [standVertical, setStandVertical] = createSignal<boolean | null>(null);
  const vertical = () =>
    held().stand ? (standVertical() ?? settledVertical()) : settledVertical();
  // Only one command can wait, so folding holds off until a stand's own commands have been taken.
  const foldWaits = () =>
    control().Pending && (held().stand || control().Requested?.control === "pose");
  const send = (command: DuoCommand) => {
    props.view.cancelInput();
    props.stream.remote.controlDuo(command);
  };
  const fold = (angle: number) => {
    if (held().stand) {
      send({
        control: "orientation",
        value: duoHoldOrientation(vertical(), props.screen.screenId),
      });
    }
    send({ control: "angle", value: angle });
  };
  const stand = (pose: "laptop" | "tent") => {
    if (!held().stand) setStandVertical(settledVertical());
    send({ control: "pose", value: pose });
  };
  const folded = (id: "closed" | "half" | "open") => !held().stand && held().fold === id;
  return (
    <div aria-label="iPhone Duo stands" class="flex flex-col items-center gap-2">
      <PoseGroup label="Fold shape">
        <PoseButton
          label="Closed"
          pressed={folded("closed")}
          disabled={!enabled() || foldWaits()}
          onClick={() => fold(0)}
        >
          <PoseGlyph pose="closed" rotated={!vertical()} />
        </PoseButton>
        <PoseButton
          label={vertical() ? "Book" : "Laptop"}
          pressed={folded("half")}
          disabled={!enabled() || foldWaits()}
          onClick={() => fold(90)}
        >
          <PoseGlyph pose="book" rotated={!vertical()} />
        </PoseButton>
        <PoseButton
          label="Open"
          pressed={folded("open")}
          disabled={!enabled() || foldWaits()}
          onClick={() => fold(180)}
        >
          <PoseGlyph pose="open" rotated={!vertical()} />
        </PoseButton>
      </PoseGroup>
      <PoseGroup label="Device stance">
        <PoseButton
          label="Laptop stand"
          pressed={props.screen.hingePose === "laptop"}
          disabled={!enabled()}
          onClick={() => stand("laptop")}
        >
          <PoseGlyph pose="laptop" />
        </PoseButton>
        <PoseButton
          label="Tent stand"
          pressed={props.screen.hingePose === "tent"}
          disabled={!enabled()}
          onClick={() => stand("tent")}
        >
          <PoseGlyph pose="tent" />
        </PoseButton>
      </PoseGroup>
      <PoseError message={control().Error} />
    </div>
  );
}

function PoseGroup(props: { label?: string; children: JSX.Element }) {
  return (
    <div
      role={props.label === undefined ? undefined : "group"}
      aria-label={props.label}
      class="pointer-events-auto flex shrink-0 flex-col items-center gap-1 rounded-full border border-border/50 bg-background/80 p-1 shadow-sm"
    >
      {props.children}
    </div>
  );
}

function PoseButton(props: {
  label: string;
  pressed: boolean;
  disabled: boolean;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <Button
      size="icon"
      variant={props.pressed ? "secondary" : "ghost"}
      aria-label={props.label}
      aria-pressed={props.pressed ? "true" : "false"}
      data-tip={props.label}
      data-tip-side="left"
      disabled={props.disabled}
      onClick={() => props.onClick()}
    >
      {props.children}
    </Button>
  );
}

function PoseError(props: { message: string | null }) {
  return (
    <Show when={props.message}>
      {(message) => (
        <span
          tabindex={0}
          role="alert"
          aria-label={message()}
          data-tip={message()}
          data-tip-side="left"
          class="pointer-events-auto text-xs text-destructive"
        >
          !
        </span>
      )}
    </Show>
  );
}

function PoseGlyph(props: { pose: DuoPose; rotated?: boolean }) {
  const stance = () => (props.pose === "laptop" || props.pose === "tent" ? props.pose : null);
  return (
    <svg
      viewBox={stance() === null ? "0 0 24 24" : "0 0 22 16"}
      fill="none"
      stroke="currentColor"
      stroke-width={stance() === null ? 1.35 : 1.25}
      stroke-linecap="round"
      stroke-linejoin="round"
      class={["size-7 shrink-0", { "rotate-90": props.rotated === true }]}
      aria-hidden="true"
    >
      <Switch>
        <Match when={stance()}>{(pose) => <path d={STANCES[pose()]} />}</Match>
        <Match when={props.pose === "closed"}>
          <rect x="5.8" y="3" width="12.4" height="18" rx="2.2" />
          <circle cx="15.4" cy="5.7" r=".6" fill="currentColor" stroke="none" />
          <path d="M10.6 18.2h2.8" />
        </Match>
        <Match when={props.pose === "book"}>
          <path d="M4.6 18.1V5.9Q4.6 4.9 5.9 4.9L12 7.5L18.1 4.9Q19.4 4.9 19.4 5.9V18.1Q19.4 19.1 18.1 19.1L12 16.5L5.9 19.1Q4.6 19.1 4.6 18.1Z" />
        </Match>
        <Match when={props.pose === "open"}>
          <rect x="2.5" y="5" width="19" height="14" rx="2.4" />
          <path d="M10.5 16.3h3" />
        </Match>
      </Switch>
    </svg>
  );
}
