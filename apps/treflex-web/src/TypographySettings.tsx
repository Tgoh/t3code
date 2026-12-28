// Follows TypographySettings.tsx and FontFamilyPicker.tsx in apps/web/src/components/settings.
import {
  DEFAULT_CLIENT_SETTINGS,
  MAX_CODE_FONT_SIZE,
  MAX_INTERFACE_FONT_SIZE,
  MAX_PROMPT_FONT_SIZE,
  MAX_TERMINAL_FONT_SIZE,
  MIN_CODE_FONT_SIZE,
  MIN_INTERFACE_FONT_SIZE,
  MIN_PROMPT_FONT_SIZE,
  MIN_TERMINAL_FONT_SIZE,
} from "@t3tools/contracts";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { AdvancedSettings } from "./AdvancedSettings";
import { separatesFonts, terminalFont } from "./appearanceVariables";
import Environment from "./Environment";
import { Check } from "./icons";
import type { IWireClientSettings } from "./Infrastructure/settings";
import { setSeparateFonts } from "./Preferences";
import { writeSetting } from "./Settings";
import { type ISettingRow, SEPARATE_FONTS_ID } from "./settingsPages";
import { ResetButton, SettingRows, SettingsRowFrame, SettingsSection } from "./SettingsView";
import {
  DEFAULT_CODE_FONT_STACK,
  DEFAULT_SANS_FONT_STACK,
  displayFontFamily,
  isFontFamilyAvailable,
  isMonospaceFamily,
  queryInstalledFontFamilies,
  resolveDefaultFamilyLabel,
} from "./stockFiles";
import { fontStack } from "./terminalFont";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "./ui/Combobox";
import { DraftInput } from "./ui/DraftInput";
import { Presence } from "./ui/Presence";
import {
  Select,
  SelectChevron,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  selectTriggerClass,
  SelectValue,
} from "./ui/Select";
import { Switch } from "./ui/Switch";
import { stackedThreadToast, toastManager } from "./ui/toastStore";

type IFamilyKey = "fontFamilySans" | "fontFamilyComposer" | "fontFamilyCode" | "fontFamilyTerminal";
type ISizeKey = "fontSizeInterface" | "fontSizePrompt" | "fontSizeCode" | "fontSizeTerminal";

const DEFAULT_FAMILY = "";
const PREVIEW = "mt-3 mb-3.5 overflow-x-auto rounded-lg border border-border px-3 py-2";

export function TypographySettings(props: { rows: ISettingRow[] }) {
  const environmentState = useEntity(useProvider(Environment));
  return (
    <Show when={environmentState().Local.ClientSettings}>
      {(settings) => <Typography settings={settings()} rows={props.rows} />}
    </Show>
  );
}

function Typography(props: { settings: IWireClientSettings; rows: ISettingRow[] }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const chosen = () => environmentState().Local.Preferences.SeparateFonts;
  const separate = () => separatesFonts(chosen(), props.settings);
  const [installed, setInstalled] = createSignal<readonly string[] | null>(null);
  const discover = async () => {
    const found = await queryInstalledFontFamilies();
    if (found.status === "granted") setInstalled(found.families);
  };
  onSettled(() => {
    // Asking outright would show the browser's permission prompt to anyone who opens the page.
    void navigator.permissions?.query({ name: "local-fonts" as PermissionName }).then(
      (status) => {
        if (status.state === "granted") void discover();
      },
      () => {},
    );
  });
  const defaults = {
    Sans: resolveDefaultFamilyLabel(DEFAULT_SANS_FONT_STACK) ?? "System default",
    Code: resolveDefaultFamilyLabel(DEFAULT_CODE_FONT_STACK) ?? "System monospace",
  };
  const shared = () => ({
    settings: props.settings,
    installed: installed(),
    onDiscover: () => void discover(),
  });
  return (
    <SettingsSection title="Typography">
      <FontRow
        {...shared()}
        id="fontFamilySans"
        title="Interface font"
        description="Everything outside code blocks and the terminal."
        defaultFamily={defaults.Sans}
        family="fontFamilySans"
        size={{
          Key: "fontSizeInterface",
          Min: MIN_INTERFACE_FONT_SIZE,
          Max: MAX_INTERFACE_FONT_SIZE,
        }}
      >
        <Show when={!separate()}>
          <PromptPreview />
        </Show>
      </FontRow>
      <Show
        when={separate()}
        fallback={
          <FontRow
            {...shared()}
            id="fontFamilyCode"
            title="Monospace font"
            description="Code blocks, diffs, file previews, and the terminal."
            defaultFamily={defaults.Code}
            family="fontFamilyCode"
            monospace
            size={{ Key: "fontSizeCode", Min: MIN_CODE_FONT_SIZE, Max: MAX_CODE_FONT_SIZE }}
          >
            <CodePreview />
            <TerminalPreview settings={props.settings} separate={false} />
          </FontRow>
        }
      >
        <FontRow
          {...shared()}
          id="fontFamilyComposer"
          title="Prompt font"
          description="Only the box you write prompts in. Mono works well here."
          defaultFamily={props.settings.fontFamilySans.trim() || defaults.Sans}
          family="fontFamilyComposer"
          size={{ Key: "fontSizePrompt", Min: MIN_PROMPT_FONT_SIZE, Max: MAX_PROMPT_FONT_SIZE }}
        >
          <PromptPreview />
        </FontRow>
        <FontRow
          {...shared()}
          id="fontFamilyCode"
          title="Code font"
          description="Code blocks, diffs, and file previews."
          defaultFamily={defaults.Code}
          family="fontFamilyCode"
          monospace
          size={{ Key: "fontSizeCode", Min: MIN_CODE_FONT_SIZE, Max: MAX_CODE_FONT_SIZE }}
        >
          <CodePreview />
        </FontRow>
        <FontRow
          {...shared()}
          id="fontFamilyTerminal"
          title="Terminal font"
          description="Terminal output, independent from code blocks and diffs."
          defaultFamily={defaults.Code}
          family="fontFamilyTerminal"
          monospace
          size={{
            Key: "fontSizeTerminal",
            Min: MIN_TERMINAL_FONT_SIZE,
            Max: MAX_TERMINAL_FONT_SIZE,
          }}
        >
          <TerminalPreview settings={props.settings} separate />
        </FontRow>
      </Show>
      <SettingRows rows={props.rows} />
      <AdvancedSettings settingIds={[SEPARATE_FONTS_ID]}>
        <SettingsRowFrame
          settingId={SEPARATE_FONTS_ID}
          title="Separate fonts"
          description="Set the prompt, code, and terminal fonts separately instead of one monospace font."
          control={
            <Switch
              checked={separate()}
              aria-label="Separate fonts"
              onCheckedChange={(checked) => void dispatch(setSeparateFonts, environment, checked)}
            />
          }
        />
      </AdvancedSettings>
    </SettingsSection>
  );
}

function FontRow(props: {
  id: string;
  title: string;
  description: string;
  defaultFamily: string;
  settings: IWireClientSettings;
  /** The device's fonts, or null while the browser won't list them. */
  installed: readonly string[] | null;
  onDiscover: () => void;
  family: IFamilyKey;
  monospace?: boolean;
  size?: { Key: ISizeKey; Min: number; Max: number };
  children?: JSX.Element;
}) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const save = (patch: Partial<IWireClientSettings>) =>
    void dispatch(writeSetting, environment, { Store: "client", Patch: patch });
  const family = () => props.settings[props.family].trim();
  const changed = () =>
    family() !== DEFAULT_FAMILY ||
    (props.size !== undefined &&
      props.settings[props.size.Key] !== DEFAULT_CLIENT_SETTINGS[props.size.Key]);
  const refuse = (title: string, description: string) =>
    void toastManager.add(stackedThreadToast({ type: "error", title, description }));
  const choose = (next: string) => {
    const name = next.trim();
    if (name !== DEFAULT_FAMILY && !isFontFamilyAvailable(name))
      return refuse(
        `"${name}" isn't on this device`,
        "Check the name, or install the font. The current font was kept.",
      );
    if (name !== DEFAULT_FAMILY && props.monospace === true && !isMonospaceFamily(name))
      return refuse(
        `"${name}" isn't monospace`,
        "Code and terminal need a fixed-width font, so the current font was kept.",
      );
    if (name !== family()) save({ [props.family]: name });
  };
  return (
    <SettingsRowFrame
      settingId={props.id}
      title={
        <>
          {props.title}
          <Show when={changed()}>
            <ResetButton
              label={props.title.toLowerCase()}
              onClick={() =>
                save({
                  [props.family]: DEFAULT_CLIENT_SETTINGS[props.family],
                  ...(props.size !== undefined && {
                    [props.size.Key]: DEFAULT_CLIENT_SETTINGS[props.size.Key],
                  }),
                })
              }
            />
          </Show>
        </>
      }
      description={props.description}
      control={
        <>
          <Show
            when={props.installed}
            fallback={
              <DraftInput
                size="sm"
                class="min-w-0 flex-1 sm:w-44 sm:flex-none"
                aria-label={`${props.title} family`}
                autocapitalize="off"
                autocomplete="off"
                spellcheck="false"
                maxlength={200}
                placeholder={props.defaultFamily}
                value={family()}
                onPointerUp={props.onDiscover}
                onCommit={choose}
              />
            }
          >
            {(families) => (
              <FamilyPicker
                label={`${props.title} family`}
                defaultFamily={props.defaultFamily}
                families={families()}
                value={family()}
                onPick={choose}
              />
            )}
          </Show>
          <Show when={props.size}>
            {(size) => (
              <Select
                value={String(props.settings[size().Key])}
                onValueChange={(next) => save({ [size().Key]: Number(next) })}
              >
                <SelectTrigger
                  size="sm"
                  class="w-22 min-w-0 shrink-0"
                  aria-label={`${props.title} size`}
                >
                  <SelectValue>{props.settings[size().Key]} px</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <For
                    each={Array.from(
                      { length: size().Max - size().Min + 1 },
                      (_, index) => size().Min + index,
                    )}
                  >
                    {(pixels) => <SelectItem value={String(pixels)}>{pixels} px</SelectItem>}
                  </For>
                </SelectPopup>
              </Select>
            )}
          </Show>
        </>
      }
    >
      {props.children}
    </SettingsRowFrame>
  );
}

function FamilyPicker(props: {
  label: string;
  defaultFamily: string;
  families: readonly string[];
  value: string;
  onPick: (family: string) => void;
}) {
  const [trigger, setTrigger] = createSignal<HTMLElement | null>(null);
  const [query, setQuery] = createSignal("");
  const matches = (text: string) => text.toLowerCase().includes(query().trim().toLowerCase());
  const shown = createMemo(() => [
    ...(matches(props.defaultFamily) || matches("default") ? [DEFAULT_FAMILY] : []),
    ...props.families.filter(matches),
  ]);
  const pick = (family: string) => {
    setTrigger(null);
    props.onPick(family);
  };
  return (
    <>
      <ComboboxTrigger
        class={selectTriggerClass("sm", "min-w-0 flex-1 sm:w-44 sm:flex-none")}
        aria-label={props.label}
        onOpen={(element) => {
          setQuery("");
          setTrigger((held) => (held === null ? element : null));
        }}
      >
        <span class="min-w-0 flex-1 truncate text-left">{props.value || props.defaultFamily}</span>
        <SelectChevron />
      </ComboboxTrigger>
      <Presence when={trigger()} keyed>
        {(anchor) => (
          <Combobox value={props.value}>
            <ComboboxPopup
              anchor={anchor()}
              align="end"
              class="w-72"
              onClose={() => setTrigger(null)}
            >
              <ComboboxSearchInput
                placeholder="Search fonts…"
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
              />
              <ComboboxEmpty>{shown().length === 0 ? "No fonts found." : null}</ComboboxEmpty>
              <ComboboxList>
                <For each={shown()}>
                  {(family) => (
                    <ComboboxItem
                      value={family}
                      class="[contain-intrinsic-block-size:auto_1.75rem] [content-visibility:auto]"
                      onClick={() => pick(family)}
                    >
                      <span
                        class="min-w-0 flex-1 truncate"
                        style={{ "font-family": displayFontFamily(family || props.defaultFamily) }}
                      >
                        {family || props.defaultFamily}
                      </span>
                      <Show when={family === DEFAULT_FAMILY}>
                        <span class="text-3xs text-muted-foreground/60">default</span>
                      </Show>
                      <Show when={family === props.value}>
                        <Check class="size-3.5 text-muted-foreground" />
                      </Show>
                    </ComboboxItem>
                  )}
                </For>
              </ComboboxList>
            </ComboboxPopup>
          </Combobox>
        )}
      </Presence>
    </>
  );
}

function PromptPreview() {
  return (
    <p
      class={`${PREVIEW} bg-background font-(family-name:--font-composer,var(--font-sans)) text-(length:--font-size-prompt,0.875rem) leading-relaxed`}
      data-font-preview="prompt"
    >
      Fix the flaky test in surface.test.ts and align the header with SettingsPanels.tsx before
      shipping.
    </p>
  );
}

function CodePreview() {
  return (
    <pre
      class={`${PREVIEW} bg-(--code-background) font-mono text-(length:--font-size-code,13px) leading-relaxed text-(--code-foreground)`}
      data-font-preview="code"
    >
      {"  export function formatUser(user: User) {\n"}
      <span class="text-diff-deletion">{"-   return user.name.toUpperCase();\n"}</span>
      <span class="text-diff-addition">
        {"+   return `${user.name} <${user.email}>`; // 0O 1lI\n"}
      </span>
      {"  }"}
    </pre>
  );
}

function TerminalPreview(props: { settings: IWireClientSettings; separate: boolean }) {
  const font = () => terminalFont(props.separate, props.settings);
  return (
    <pre
      class={`${PREVIEW} bg-(--terminal-background) leading-snug text-(--terminal-foreground)`}
      style={{
        "font-family": fontStack(font().Family, "var(--font-mono-default)"),
        "font-size": `${font().Size}px`,
      }}
      data-font-preview="terminal"
    >
      {
        "→ t3code git:(main) ✗ vpr dev\n\n  VITE v7.1.1  ready in 1.24s\n  → Local: http://127.0.0.1:5173/\n\n  ✓ 85 passed   △ 2 warnings   ✗ 0 failed"
      }
    </pre>
  );
}
