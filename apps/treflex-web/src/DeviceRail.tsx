// Follows apps/web/src/components/device/DeviceControlsRail.tsx.
import type { JSX } from "@solidjs/web";
import type { DeviceHostSummary, DevicePlatform } from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import DeviceControls, { changeDevice } from "./DeviceControls";
import { DeviceFoldControls } from "./DeviceFoldControls";
import type { IDeviceStream } from "./deviceStream";
import type { IDeviceView } from "./deviceView";
import {
  Box,
  Camera,
  ChevronLeft,
  Ellipsis,
  House,
  Keyboard,
  Maximize,
  Moon,
  PictureInPicture2,
  Power,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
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
  view: IDeviceView;
  toolsOpen: boolean;
  onTools: () => void;
  capturing: boolean;
  onScreenshot: () => void;
  onFloat: () => void;
  onClose: () => void;
  onPowerOff: () => void;
}) {
  const controls = useProvider(DeviceControls);
  const controlsState = useEntity(controls);
  const dispatch = useDispatch();
  const settings = () => controlsState().Detail?.settings;
  const locked = () => controlsState().Pending || controlsState().Detail === null;
  const inputLost = () => !props.stream.state().InputConnected;
  const streaming = () => props.stream.state().Status === "streaming";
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
            disabled={inputLost() || (props.view.phone() && props.view.keyboardAttached())}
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
          <RailButton
            label="Device tools"
            pressed={props.toolsOpen}
            disabled={false}
            onClick={props.onTools}
          >
            <SlidersHorizontal />
          </RailButton>
        </Show>
        <Show when={!simlock()}>
          <RailButton
            label={props.capturing ? "Capturing screenshot" : "Save screenshot"}
            disabled={!streaming() || props.capturing}
            onClick={props.onScreenshot}
          >
            <Camera />
          </RailButton>
        </Show>
        <RailMenu label="More device actions" disabled={false} align="end" icon={<Ellipsis />}>
          <MenuItem onClick={props.onFloat}>
            <PictureInPicture2 />
            Float device over chat
          </MenuItem>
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
        <RailDivider />
        <RailButton
          label="3D view"
          pressed={props.view.phone()}
          disabled={!streaming() || props.view.phoneBlocked() !== null}
          blocked={props.view.phoneBlocked()}
          onClick={props.view.showPhone}
        >
          <Box />
        </RailButton>
        <RailButton
          label="Flat view"
          pressed={!props.view.phone()}
          disabled={!streaming()}
          onClick={props.view.showFlat}
        >
          <Smartphone />
        </RailButton>
        <Show when={props.view.phone()}>
          <Show when={props.view.keyboard}>
            <RailButton
              label={
                props.view.keyboardAttached() ? "Detach Magic Keyboard" : "Attach Magic Keyboard"
              }
              pressed={props.view.keyboardAttached()}
              disabled={false}
              onClick={props.view.toggleKeyboard}
            >
              <Keyboard />
            </RailButton>
          </Show>
          <RailButton label="Restore 3D view" disabled={false} onClick={props.view.resetView}>
            <Maximize />
          </RailButton>
        </Show>
      </div>
      <DeviceFoldControls stream={props.stream} view={props.view} />
    </aside>
  );
}

function RailDivider() {
  return <div aria-hidden="true" class="my-1 h-px w-5 shrink-0 bg-border/70" />;
}

function RailButton(props: {
  label: string;
  /** Left out for a button that isn't a switch. */
  pressed?: boolean;
  disabled: boolean;
  /** Why the button can't be used, told in place of its name. */
  blocked?: string | null;
  onClick: () => void;
  children: JSX.Element;
}) {
  const blocked = () => (props.disabled ? (props.blocked ?? null) : null);
  // A disabled button takes no focus, so the span around it does, to show the reason.
  return (
    <span
      class="inline-flex"
      tabindex={blocked() === null ? undefined : 0}
      role={blocked() === null ? undefined : "group"}
      aria-label={blocked() === null ? undefined : props.label}
      data-tip={blocked() ?? props.label}
      data-tip-side="left"
    >
      <Button
        size="icon-sm"
        variant={props.pressed === true ? "secondary" : "ghost"}
        aria-label={props.label}
        aria-pressed={props.pressed === undefined ? undefined : props.pressed ? "true" : "false"}
        disabled={props.disabled}
        onClick={() => props.onClick()}
      >
        {props.children}
      </Button>
    </span>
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
