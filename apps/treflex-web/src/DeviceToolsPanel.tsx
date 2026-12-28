// Follows apps/web/src/components/device/DeviceToolsPanel.tsx.
import type { JSX } from "@solidjs/web";
import type { DevicePermission, DevicePlatform } from "@t3tools/contracts";
import { createEffect, createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import DeviceControls, { changeDevice, type IDeviceChange } from "./DeviceControls";
import { ChevronDown, X } from "./icons";
import {
  appendDeviceEventLog,
  type DeviceEventLogEntry,
  type DeviceForegroundInfo,
  type DeviceHubTarget,
  subscribeDeviceEventLog,
} from "./stockDevices";
import { Button } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { Input } from "./ui/Input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Spinner } from "./ui/Spinner";
import { Switch } from "./ui/Switch";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";

interface IOption<V extends string> {
  readonly Value: V;
  readonly Label: string;
}

const TEXT_SIZES = [
  { Value: "small", Label: "Small" },
  { Value: "default", Label: "Default" },
  { Value: "large", Label: "Large" },
  { Value: "extra-large", Label: "Extra large" },
] as const;

const COLOR_FILTERS = [
  { Value: "none", Label: "None" },
  { Value: "grayscale", Label: "Grayscale" },
  { Value: "red-green", Label: "Red / green (protanopia)" },
  { Value: "green-red", Label: "Green / red (deuteranopia)" },
  { Value: "blue-yellow", Label: "Blue / yellow (tritanopia)" },
] as const;

const ORIENTATIONS = [
  { Value: "portrait", Label: "Portrait" },
  { Value: "landscape_left", Label: "Landscape left" },
  { Value: "portrait_upside_down", Label: "Upside down" },
  { Value: "landscape_right", Label: "Landscape right" },
] as const;

const PERMISSIONS: Record<DevicePlatform, readonly IOption<DevicePermission>[]> = {
  ios: [
    { Value: "camera", Label: "Camera" },
    { Value: "microphone", Label: "Microphone" },
    { Value: "photos", Label: "Photos" },
    { Value: "contacts", Label: "Contacts" },
    { Value: "calendar", Label: "Calendar" },
    { Value: "reminders", Label: "Reminders" },
    { Value: "location", Label: "Location" },
    { Value: "notifications", Label: "Notifications" },
    { Value: "motion", Label: "Motion" },
    { Value: "media-library", Label: "Media library" },
    { Value: "faceid", Label: "Face ID" },
  ],
  android: [
    { Value: "camera", Label: "Camera" },
    { Value: "microphone", Label: "Microphone" },
    { Value: "photos", Label: "Photos" },
    { Value: "contacts", Label: "Contacts" },
    { Value: "calendar", Label: "Calendar" },
    { Value: "location", Label: "Location" },
    { Value: "notifications", Label: "Notifications" },
    { Value: "motion", Label: "Physical activity" },
  ],
};

const PLACES = [
  { Label: "San Francisco", Latitude: 37.7749, Longitude: -122.4194 },
  { Label: "New York", Latitude: 40.7128, Longitude: -74.006 },
  { Label: "London", Latitude: 51.5074, Longitude: -0.1278 },
  { Label: "Stockholm", Latitude: 59.3293, Longitude: 18.0686 },
  { Label: "Tokyo", Latitude: 35.6762, Longitude: 139.6503 },
] as const;

/** Answers whether the device took the change. */
type IChange = (body: IDeviceChange) => Promise<boolean | undefined>;

/** The settings and tools of the device on screen, beside it. */
export function DeviceToolsPanel(props: {
  target: DeviceHubTarget;
  /** What the device's host warns about. */
  hostDiagnostics: string | undefined;
  foreground: DeviceForegroundInfo | null;
  axOverlay: boolean;
  onAxOverlay: (shown: boolean) => void;
  onClose: () => void;
}) {
  const controls = useProvider(DeviceControls);
  const controlsState = useEntity(controls);
  const dispatch = useDispatch();
  const change: IChange = (body) => dispatch(changeDevice, controls, body);
  const settings = () => controlsState().Detail?.settings;
  const locked = () => controlsState().Pending || controlsState().Detail === null;
  const ios = () => props.target.platform === "ios";
  const appId = () => props.foreground?.id ?? "";
  return (
    <div class="absolute inset-y-0 right-0 z-10 flex min-h-0 w-full max-w-72 flex-col border-l border-border bg-background text-sm shadow-lg @[700px]:static @[700px]:w-72 @[700px]:shrink-0 @[700px]:shadow-none">
      <div class="flex h-9 shrink-0 items-center gap-2 border-b px-3">
        <span class="font-medium">Tools</span>
        <Show when={controlsState().Pending}>
          <Spinner size="sm" />
        </Show>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label="Close tools"
          class="ml-auto"
          onClick={() => props.onClose()}
        >
          <X />
        </Button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <Show when={controlsState().Error}>
          {(error) => (
            <p class="border-b bg-destructive/10 px-3 py-2 text-xs text-destructive">{error()}</p>
          )}
        </Show>
        <Show when={controlsState().Detail === null && controlsState().Error === null}>
          <div class="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
            <Spinner size="sm" /> Reading device settings…
          </div>
        </Show>
        <Show when={props.hostDiagnostics}>
          {(diagnostics) => (
            <Section title="Host diagnostics">
              <p class="whitespace-pre-line text-xs text-muted-foreground">{diagnostics()}</p>
            </Section>
          )}
        </Show>
        <Section title="App">
          <Row label="Foreground">
            <span class="truncate font-mono text-xs">{appId() || "-"}</span>
          </Row>
          <Show when={appId() !== ""}>
            <div class="flex gap-1.5">
              <Button
                size="xs"
                variant="outline"
                disabled={locked()}
                onClick={() => void change({ type: "terminateApp", appId: appId() })}
              >
                Terminate
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={locked()}
                onClick={() => void change({ type: "launchApp", appId: appId() })}
              >
                Relaunch
              </Button>
            </div>
          </Show>
          <SubmitRow
            placeholder="https://… or myapp://"
            action="Open"
            disabled={locked()}
            onSubmit={(url) => change({ type: "openUrl", url })}
          />
          <SubmitRow
            placeholder={ios() ? "Bundle ID to launch" : "Package name to launch"}
            action="Launch"
            disabled={locked()}
            onSubmit={(id) => change({ type: "launchApp", appId: id })}
          />
        </Section>
        <Section title={ios() ? "Simulator" : "Emulator"}>
          <Row label="Appearance">
            <ToggleGroup
              aria-label="Appearance"
              value={[settings()?.appearance ?? ""]}
              onValueChange={([next]) => {
                if (next === "light" || next === "dark") {
                  void change({ type: "setAppearance", value: next });
                }
              }}
            >
              <Toggle value="light" disabled={locked()}>
                Light
              </Toggle>
              <Toggle value="dark" disabled={locked()}>
                Dark
              </Toggle>
            </ToggleGroup>
          </Row>
          <Row label="Text size">
            <ChoiceSelect
              label="Text size"
              value={settings()?.textSize ?? null}
              options={TEXT_SIZES}
              disabled={locked()}
              onChange={(value) => void change({ type: "setTextSize", value })}
            />
          </Row>
          <Show
            when={ios()}
            fallback={
              <Row label="Orientation">
                <ChoiceSelect
                  label="Orientation"
                  value={null}
                  placeholder="Rotate to…"
                  options={ORIENTATIONS}
                  disabled={locked()}
                  onChange={(value) => void change({ type: "setOrientation", value })}
                />
              </Row>
            }
          >
            <Row label="Liquid Glass">
              <ToggleGroup
                aria-label="Liquid Glass"
                value={[settings()?.liquidGlass ?? ""]}
                onValueChange={([next]) => {
                  if (next === "clear" || next === "tinted") {
                    void change({ type: "setLiquidGlass", value: next });
                  }
                }}
              >
                <Toggle value="clear" disabled={locked() || settings()?.liquidGlass === undefined}>
                  Clear
                </Toggle>
                <Toggle value="tinted" disabled={locked() || settings()?.liquidGlass === undefined}>
                  Tinted
                </Toggle>
              </ToggleGroup>
            </Row>
            <Row label="Color filter">
              <ChoiceSelect
                label="Color filter"
                value={settings()?.colorFilter ?? null}
                options={COLOR_FILTERS}
                disabled={locked()}
                onChange={(value) => void change({ type: "setColorFilter", value })}
              />
            </Row>
          </Show>
          <SwitchRow
            label="Reduce Motion"
            checked={settings()?.reduceMotion}
            disabled={locked()}
            onChange={(value) => void change({ type: "setToggle", setting: "reduceMotion", value })}
          />
          <Show
            when={ios()}
            fallback={
              <SwitchRow
                label="Network"
                checked={settings()?.networkEnabled}
                disabled={locked()}
                onChange={(value) =>
                  void change({ type: "setToggle", setting: "networkEnabled", value })
                }
              />
            }
          >
            <SwitchRow
              label="Increase Contrast"
              checked={settings()?.increaseContrast}
              disabled={locked()}
              onChange={(value) =>
                void change({ type: "setToggle", setting: "increaseContrast", value })
              }
            />
            <SwitchRow
              label="Reduce Transparency"
              checked={settings()?.reduceTransparency}
              disabled={locked()}
              onChange={(value) =>
                void change({ type: "setToggle", setting: "reduceTransparency", value })
              }
            />
            <SwitchRow
              label="Show Borders"
              checked={settings()?.showBorders}
              disabled={locked()}
              onChange={(value) =>
                void change({ type: "setToggle", setting: "showBorders", value })
              }
            />
            <SwitchRow
              label="VoiceOver"
              checked={settings()?.voiceOver}
              disabled={locked()}
              onChange={(value) => void change({ type: "setToggle", setting: "voiceOver", value })}
            />
          </Show>
        </Section>
        <Section title="Accessibility">
          <SwitchRow
            label="Overlay element frames"
            checked={props.axOverlay}
            disabled={false}
            onChange={(shown) => props.onAxOverlay(shown)}
          />
        </Section>
        <LocationSection disabled={locked()} canClear={ios()} change={change} />
        <PermissionsSection
          platform={props.target.platform}
          defaultAppId={appId()}
          disabled={locked()}
          change={change}
        />
        <Show when={ios()}>
          <Section title="Push notification">
            <SubmitRow
              placeholder="Alert text"
              action="Send"
              disabled={locked() || appId() === ""}
              onSubmit={(payload) => change({ type: "sendPush", appId: appId(), payload })}
            />
            <Show when={appId() === ""}>
              <p class="text-xs text-muted-foreground">Open an app first.</p>
            </Show>
          </Section>
          <EventLogSection target={props.target} />
        </Show>
      </div>
    </div>
  );
}

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="flex flex-col gap-2 border-b px-3 py-2.5 last:border-b-0">
      <h3 class="text-xs font-medium text-muted-foreground">{props.title}</h3>
      {props.children}
    </section>
  );
}

function Row(props: { label: string; children: JSX.Element }) {
  return (
    <div class="flex min-h-7 items-center justify-between gap-3">
      <span class="shrink-0 text-xs text-muted-foreground">{props.label}</span>
      <div class="flex min-w-0 items-center justify-end">{props.children}</div>
    </div>
  );
}

function SwitchRow(props: {
  label: string;
  /** Undefined where the device doesn't have the setting. */
  checked: boolean | undefined;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Row label={props.label}>
      <Switch
        size="sm"
        aria-label={props.label}
        checked={props.checked ?? false}
        disabled={props.disabled || props.checked === undefined}
        onCheckedChange={(checked) => props.onChange(checked)}
      />
    </Row>
  );
}

function ChoiceSelect<V extends string>(props: {
  label: string;
  value: V | null;
  options: readonly IOption<V>[];
  disabled: boolean;
  placeholder?: string;
  onChange: (value: V) => void;
}) {
  return (
    <Select
      value={props.value}
      disabled={props.disabled}
      onValueChange={(value) => {
        const chosen = props.options.find((option) => option.Value === value);
        if (chosen !== undefined) props.onChange(chosen.Value);
      }}
    >
      <SelectTrigger size="xs" class="w-40" aria-label={props.label}>
        <SelectValue placeholder={props.placeholder ?? "Unknown"}>
          {props.options.find((option) => option.Value === props.value)?.Label}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <For each={props.options}>
          {(option) => <SelectItem value={option.Value}>{option.Label}</SelectItem>}
        </For>
      </SelectPopup>
    </Select>
  );
}

function SubmitRow(props: {
  placeholder: string;
  action: string;
  disabled: boolean;
  /** Answers whether the device took it, which empties the box. */
  onSubmit: (value: string) => ReturnType<IChange>;
}) {
  const [value, setValue] = createSignal("");
  const submit = async () => {
    const trimmed = value().trim();
    if (trimmed !== "" && (await props.onSubmit(trimmed)) === true) setValue("");
  };
  return (
    <form
      class="flex gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Input
        size="compact"
        font="mono"
        class="min-w-0 flex-1"
        placeholder={props.placeholder}
        value={value()}
        disabled={props.disabled}
        onInput={(event) => setValue(event.currentTarget.value)}
      />
      <Button
        type="submit"
        size="xs"
        variant="outline"
        disabled={props.disabled || value().trim() === ""}
      >
        {props.action}
      </Button>
    </form>
  );
}

function LocationSection(props: { disabled: boolean; canClear: boolean; change: IChange }) {
  const [latitude, setLatitude] = createSignal("");
  const [longitude, setLongitude] = createSignal("");
  const valid = () =>
    latitude().trim() !== "" &&
    longitude().trim() !== "" &&
    Math.abs(Number(latitude())) <= 90 &&
    Math.abs(Number(longitude())) <= 180;
  const set = (north: number, east: number) =>
    void props.change({ type: "setLocation", latitude: north, longitude: east });
  return (
    <Section title="Location">
      <div class="flex gap-1.5">
        <Input
          size="compact"
          font="mono"
          class="min-w-0 flex-1"
          placeholder="Latitude"
          inputmode="decimal"
          value={latitude()}
          disabled={props.disabled}
          onInput={(event) => setLatitude(event.currentTarget.value)}
        />
        <Input
          size="compact"
          font="mono"
          class="min-w-0 flex-1"
          placeholder="Longitude"
          inputmode="decimal"
          value={longitude()}
          disabled={props.disabled}
          onInput={(event) => setLongitude(event.currentTarget.value)}
        />
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <Select
          value={null}
          disabled={props.disabled}
          onValueChange={(label) => {
            const place = PLACES.find((held) => held.Label === label);
            if (place === undefined) return;
            setLatitude(String(place.Latitude));
            setLongitude(String(place.Longitude));
            set(place.Latitude, place.Longitude);
          }}
        >
          <SelectTrigger size="xs" class="w-32" aria-label="Location preset">
            <SelectValue placeholder="Preset…" />
          </SelectTrigger>
          <SelectPopup align="start" alignItemWithTrigger={false}>
            <For each={PLACES}>
              {(place) => <SelectItem value={place.Label}>{place.Label}</SelectItem>}
            </For>
          </SelectPopup>
        </Select>
        <Button
          size="xs"
          variant="outline"
          disabled={props.disabled || !valid()}
          onClick={() => set(Number(latitude()), Number(longitude()))}
        >
          Set
        </Button>
        <Show when={props.canClear}>
          <Button
            size="xs"
            variant="ghost"
            disabled={props.disabled}
            onClick={() => {
              setLatitude("");
              setLongitude("");
              void props.change({ type: "clearLocation" });
            }}
          >
            Clear
          </Button>
        </Show>
      </div>
    </Section>
  );
}

function PermissionsSection(props: {
  platform: DevicePlatform;
  /** The app to change when none is typed. */
  defaultAppId: string;
  disabled: boolean;
  change: IChange;
}) {
  const [typed, setTyped] = createSignal("");
  const [permission, setPermission] = createSignal<DevicePermission>("camera");
  const appId = () => typed().trim() || props.defaultAppId;
  const decide = (decision: "grant" | "revoke" | "reset") =>
    void props.change({
      type: "setPermission",
      appId: appId(),
      permission: permission(),
      decision,
    });
  return (
    <Section title="Permissions">
      <Input
        size="compact"
        font="mono"
        placeholder={props.defaultAppId || "App ID"}
        value={typed()}
        disabled={props.disabled}
        onInput={(event) => setTyped(event.currentTarget.value)}
      />
      <div class="flex flex-wrap items-center gap-1.5">
        <ChoiceSelect
          label="Permission"
          value={permission()}
          options={PERMISSIONS[props.platform]}
          disabled={props.disabled}
          onChange={setPermission}
        />
        <Button
          size="xs"
          variant="outline"
          disabled={props.disabled || appId() === ""}
          onClick={() => decide("grant")}
        >
          Grant
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={props.disabled || appId() === ""}
          onClick={() => decide("revoke")}
        >
          Revoke
        </Button>
        <Show when={props.platform === "ios"}>
          <Button
            size="xs"
            variant="ghost"
            disabled={props.disabled || appId() === ""}
            onClick={() => decide("reset")}
          >
            Reset
          </Button>
        </Show>
      </div>
    </Section>
  );
}

function EventLogSection(props: { target: DeviceHubTarget }) {
  const [open, setOpen] = createSignal(false);
  const [entries, setEntries] = createSignal<readonly DeviceEventLogEntry[]>([]);
  createEffect(
    () => (open() ? props.target : null),
    (target) => {
      if (target === null) return;
      setEntries([]);
      return subscribeDeviceEventLog(target, (incoming, reset) =>
        setEntries((held) => appendDeviceEventLog(held, incoming, reset)),
      );
    },
  );
  return (
    <Collapsible open={open()} onOpenChange={setOpen}>
      <CollapsibleTrigger class="flex w-full items-center gap-1.5 border-b px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
        Event log
        <ChevronDown
          class={`ml-auto size-3.5 transition-transform ${open() ? "rotate-180" : ""}`}
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ol class="max-h-64 overflow-y-auto px-3 py-2 font-mono text-2xs leading-relaxed">
          <For
            each={entries()}
            keyed={(entry) => entry.id}
            fallback={<li class="text-muted-foreground">No events yet.</li>}
          >
            {(entry) => (
              <li class="flex gap-2">
                <span class="shrink-0 text-muted-foreground">
                  {entry().timestamp.slice(11, 19)}
                </span>
                <span class="truncate">{entry().summary}</span>
              </li>
            )}
          </For>
        </ol>
      </CollapsiblePanel>
    </Collapsible>
  );
}
