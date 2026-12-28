// Follows apps/web/src/components/device/DeviceControlsRail.tsx.
import type { JSX } from "@solidjs/web";
import type { DeviceHostSummary, DevicePlatform } from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import DeviceControls, { changeDevice } from "./DeviceControls";
import type { IDeviceStream } from "./deviceStream";
import {
  Camera,
  ChevronLeft,
  Ellipsis,
  House,
  Moon,
  Power,
  RotateCcw,
  Square,
  Sun,
  Type,
  X,
} from "./icons";
import { Button } from "./ui/Button";
import {
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";

const TEXT_SIZES = [
  { Id: "small", Label: "Small" },
  { Id: "default", Label: "Default" },
  { Id: "large", Label: "Large" },
  { Id: "extra-large", Label: "Extra large" },
] as const;

/** The buttons down the side of a device's screen. */
export function DeviceRail(props: {
  platform: DevicePlatform;
  hostKind: DeviceHostSummary["kind"] | undefined;
  /** The host runs commands on the device, as Expo's and Simlock's don't. */
  commands: boolean;
  stream: IDeviceStream;
  capturing: boolean;
  onScreenshot: () => void;
  onClose: () => void;
  onPowerOff: () => void;
}) {
  const controls = useProvider(DeviceControls);
  const controlsState = useEntity(controls);
  const dispatch = useDispatch();
  const settings = () => controlsState().Detail?.settings;
  const locked = () => controlsState().Pending || controlsState().Detail === null;
  const inputLost = () => !props.stream.state().InputConnected;
  const simlock = () => props.hostKind === "simlock";
  const nextAppearance = () => (settings()?.appearance === "dark" ? "light" : "dark");
  return (
    <aside
      aria-label="Device controls"
      class="pointer-events-none absolute inset-y-0 right-0 z-10 flex w-14 flex-col items-center gap-2 overflow-y-auto [justify-content:safe_center] py-3 pr-2 [scrollbar-width:none]"
    >
      <div class="pointer-events-auto flex shrink-0 flex-col items-center gap-1 overflow-y-auto rounded-full border border-border/50 bg-background/80 p-2 shadow-sm [scrollbar-width:none]">
        <RailButton
          label="Home"
          disabled={inputLost()}
          onClick={() => props.stream.remote.pressButton("home")}
        >
          <House />
        </RailButton>
        <Show when={props.platform === "android"}>
          <RailButton
            label="Back"
            disabled={inputLost()}
            onClick={() => props.stream.remote.pressButton("back")}
          >
            <ChevronLeft />
          </RailButton>
          <RailButton
            label="Recents"
            disabled={inputLost()}
            onClick={() => props.stream.remote.pressButton("recents")}
          >
            <Square />
          </RailButton>
          <Show when={props.commands}>
            <RailMenu label="Rotate device" disabled={locked()} icon={<RotateCcw />}>
              <MenuItem
                onClick={() =>
                  void dispatch(changeDevice, controls, {
                    type: "setOrientation",
                    value: "portrait",
                  })
                }
              >
                Portrait
              </MenuItem>
              <MenuItem
                onClick={() =>
                  void dispatch(changeDevice, controls, {
                    type: "setOrientation",
                    value: "landscape_left",
                  })
                }
              >
                Landscape
              </MenuItem>
            </RailMenu>
          </Show>
        </Show>
        <Show when={props.platform === "ios" && !simlock()}>
          <RailButton
            label="Rotate device"
            disabled={inputLost()}
            onClick={() => props.stream.remote.rotate()}
          >
            <RotateCcw />
          </RailButton>
        </Show>
        <Show when={props.commands}>
          <RailDivider />
          <RailButton
            label={
              nextAppearance() === "light"
                ? "Switch device to light mode"
                : "Switch device to dark mode"
            }
            disabled={locked() || !settings()?.appearance}
            onClick={() =>
              void dispatch(changeDevice, controls, {
                type: "setAppearance",
                value: nextAppearance(),
              })
            }
          >
            <Show when={settings()?.appearance === "dark"} fallback={<Moon />}>
              <Sun />
            </Show>
          </RailButton>
          <RailMenu
            label="Device text size"
            disabled={locked() || !settings()?.textSize}
            icon={<Type />}
          >
            <MenuRadioGroup
              value={settings()?.textSize ?? ""}
              onValueChange={(value) => {
                const size = TEXT_SIZES.find((held) => held.Id === value);
                if (size === undefined) return;
                void dispatch(changeDevice, controls, { type: "setTextSize", value: size.Id });
              }}
            >
              <For each={TEXT_SIZES}>
                {(size) => (
                  <MenuRadioItem value={size.Id}>
                    <span class="flex items-center gap-2">
                      <span class="flex-1">{size.Label}</span>
                      <MenuRadioItemIndicator />
                    </span>
                  </MenuRadioItem>
                )}
              </For>
            </MenuRadioGroup>
          </RailMenu>
        </Show>
        <Show when={!simlock()}>
          <RailButton
            label={props.capturing ? "Capturing screenshot" : "Save screenshot"}
            disabled={props.stream.state().Status !== "streaming" || props.capturing}
            onClick={props.onScreenshot}
          >
            <Camera />
          </RailButton>
        </Show>
        <RailMenu label="More device actions" disabled={false} align="end" icon={<Ellipsis />}>
          <MenuItem onClick={props.onClose}>
            <X />
            Close device panel
          </MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={props.onPowerOff}>
            <Power />
            {simlock() ? "Return device to the pool" : "Power off device"}
          </MenuItem>
        </RailMenu>
      </div>
    </aside>
  );
}

function RailDivider() {
  return <div aria-hidden="true" class="my-1 h-px w-5 shrink-0 bg-border/70" />;
}

function RailButton(props: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={props.label}
      data-tip={props.label}
      data-tip-side="left"
      disabled={props.disabled}
      onClick={() => props.onClick()}
    >
      {props.children}
    </Button>
  );
}

function RailMenu(props: {
  label: string;
  disabled: boolean;
  align?: "start" | "end";
  icon: JSX.Element;
  children: JSX.Element;
}) {
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  return (
    <>
      <Button
        ref={setButton}
        size="icon-sm"
        variant="ghost"
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open() ? "true" : "false"}
        data-tip={props.label}
        data-tip-side="left"
        disabled={props.disabled}
        onClick={() => setOpen((held) => !held)}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        {props.icon}
      </Button>
      <Presence when={open() && button()}>
        {(anchor) => (
          <MenuPopup
            anchor={anchor()}
            side="left"
            align={props.align ?? "center"}
            onClose={() => setOpen(false)}
          >
            {props.children}
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}
