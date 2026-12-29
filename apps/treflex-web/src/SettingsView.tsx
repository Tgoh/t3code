import { resolveEventKeys } from "@t3tools/shared/keybindingMatching";
import { resolvePastedPath } from "@t3tools/shared/path";
import {
  children as resolveChildren,
  createMemo,
  createSignal,
  flush,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch as SolidSwitch,
} from "solid-js";
import { Dynamic, type JSX } from "@solidjs/web";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { AboutSettings } from "./AboutSettings";
import { AccessSettings } from "./AccessSettings";
import { AdvancedSettings } from "./AdvancedSettings";
import { ArchivedThreads } from "./ArchivedThreads";
import { ProjectBadge } from "./brand";
import { DefaultActions } from "./DefaultActions";
import {
  DETAILS_ITEMS,
  detailsVisibility,
  isDefaultVisibility,
  RESET_DETAILS_ITEMS,
} from "./detailsItems";
import { DevicesSettings } from "./DevicesSettings";
import { DiagnosticsSettings } from "./DiagnosticsSettings";
import { ThemeSettings } from "./ThemeSettings";
import { ThreadDetailsItemsMenu } from "./ThreadDetailsItemsMenu";
import Environment from "./Environment";
import { serverStage, themeShowsArt } from "./environmentIdentity";
import { PanelAnimationsPreview } from "./PanelAnimationsPreview";
import { paintedTheme, setSeparateFonts } from "./Preferences";
import * as Icons from "./icons";
import type { IWireProject } from "./Infrastructure/wire";
import { KeybindingsSettings } from "./KeybindingsSettings";
import { LabsNotice } from "./LabsNotice";
import { LicensesSettings } from "./LicensesSettings";
import { arrowStep, stepHighlight } from "./listNavigation";
import { MaintenanceSettings } from "./MaintenanceSettings";
import { ModelSetting, ModelSettingNote } from "./ModelSetting";
import {
  type INavigationEntry,
  NAVIGATION_ENTRIES,
  showNavigation,
  shownNavigation,
} from "./navigationEntries";
import { RemoveProjectDialog } from "./ProjectFolder";
import { ProjectIconRow } from "./ProjectIconSettings";
import { ProjectRepositories, ProjectWorktreeLayout } from "./ProjectRepositories";
import { ChooseProject, ProjectCheckouts, ProjectDefaults } from "./ProjectSections";
import { RetentionControl } from "./RetentionControl";
import { ScheduledTasksSettings } from "./ScheduledTasksSettings";
import { SecretsSettings } from "./SecretsSettings";
import {
  builtSettingsPage,
  DEFAULT_ACTIONS_ID,
  descriptionParts,
  type ISettingRow,
  type ISettingsHeld,
  type ISettingsPageId,
  type ISettingsSection,
  type ISettingValue,
  offersPage,
  SETTINGS_NAV,
  type ISettingsSearchItem,
  RETENTION_OFF,
  rowDescription,
  selectOptions,
  PROMPT_FONT_ID,
  rowReset,
  SETTINGS_SECTIONS,
  settingsNavId,
  settingsPageOf,
  shownRows,
  TERMINAL_FONT_ID,
  unsupportedNote,
} from "./settingsPages";
import { searchSettings, settingsSearchItems } from "./settingsSearch";
import Shell from "./Shell";
import { SidebarToggle } from "./Sidebar";
import { isNotificationMode } from "./threadNotifications";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Caught } from "./ui/Caught";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  openComboboxFromKeys,
} from "./ui/Combobox";
import { DraftInput } from "./ui/DraftInput";
import { Input } from "./ui/Input";
import { Kbd } from "./ui/Kbd";
import {
  MenuCheckboxItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  openMenuFromKeys,
} from "./ui/Menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Presence } from "./ui/Presence";
import { BREADCRUMB, CRUMB_MUTED, CRUMB_SEPARATOR, CRUMB_TITLE, PageHeader } from "./ui/PageHeader";
import { SidebarInput, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "./ui/Sidebar";
import { toastManager } from "./ui/toastStore";
import { SIDEBAR_SHEET_QUERY } from "./viewport";
import { Switch } from "./ui/Switch";
import { Textarea } from "./ui/Textarea";
import { scrollToSetting } from "./navigation";
import { SnoozePresetsRow } from "./SnoozePresetsRow";
import { SourceControlSettings } from "./SourceControlSettings";
import { TelemetrySettings } from "./TelemetrySettings";
import { ToolsSettings } from "./ToolsSettings";
import { TypographySettings } from "./TypographySettings";
import { MicrophoneSettings } from "./MicrophoneSettings";
import { EngineRows } from "./SpeechSettings";
import { VoiceSetup } from "./VoiceSettings";
import { currentProjectId, projectCommand } from "./Environment";
import {
  chooseNotificationMode as chooseNotificationModeAction,
  openView,
  saveServerSettings,
  writeSetting,
} from "./Settings";

const SCOPE_SEARCH_THRESHOLD = 6;
const ALL_PROJECTS = "";
const ALL_PROJECTS_LABEL = "All projects";

const loading = "m-0 px-4 text-[0.8125rem] text-muted-foreground";
const note = "m-0 px-4 text-[0.8125rem] text-muted-foreground [&_code]:text-[0.75rem]";
const mutedValue = "text-[0.8125rem] text-muted-foreground";
const toolbar = "flex flex-wrap items-center gap-2 px-4 text-[0.875rem]";
const rowSelect = "w-full md:w-auto md:min-w-44";
const descriptionLink = "cursor-pointer text-inherit underline underline-offset-2";

export function SettingsView(props: { page: string }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const page = () => builtSettingsPage(props.page);
  const label = () => settingsPageOf(page())?.Label ?? "";
  // Null follows the open thread's project.
  const [projectScope, setProjectScope] = createSignal<string | null>(null);
  const [keybindingJumps, setKeybindingJumps] = createSignal(0);
  const scopeTo = (item: ISettingsSearchItem) => {
    if (item.Page === "keybindings") setKeybindingJumps((held) => held + 1);
    if (item.Id === PROMPT_FONT_ID || item.Id === TERMINAL_FONT_ID)
      void dispatch(setSeparateFonts, environment, true);
    if (item.Page !== "projects") return;
    if (item.Id === DEFAULT_ACTIONS_ID) setProjectScope(ALL_PROJECTS);
    else setProjectScope((held) => (held === ALL_PROJECTS ? null : held));
  };
  return (
    <div class="flex h-full min-h-0 flex-col">
      <PageHeader variant="page">
        <SidebarToggle />
        <div class={BREADCRUMB}>
          <span class={CRUMB_MUTED}>Settings</span>
          <span class={CRUMB_SEPARATOR}>/</span>
          <h1 class={CRUMB_TITLE}>{label()}</h1>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close settings"
          data-tip="Close"
          onClick={() => dispatch(openView, environment, null)}
        >
          <Icons.X />
        </Button>
      </PageHeader>
      <div class="relative flex min-h-0 flex-1">
        <SettingsNav page={settingsNavId(page())} onOpen={scopeTo} />
        <div class="min-w-0 flex-1 overflow-y-auto" data-settings-page-scroll>
          <div
            class={`mx-auto flex flex-col px-6 pt-6 pb-12 ${page() === "diagnostics" ? "max-w-6xl gap-10" : "max-w-4xl gap-8"}`}
          >
            <SolidSwitch>
              <Match when={page() === "appearance"}>
                <ThemeSettings />
                <Sections
                  sections={SETTINGS_SECTIONS.appearance.slice(0, 1)}
                  lastRow={<ThreadDetailsItemsRow />}
                />
                <TypographySettings rows={SETTINGS_SECTIONS.appearance[1]!.Rows} />
              </Match>
              <Match when={page() === "general"}>
                <Sections sections={SETTINGS_SECTIONS.general} />
                <TelemetrySettings />
              </Match>
              <Match when={page() === "chat"}>
                <Sections sections={SETTINGS_SECTIONS.chat} />
              </Match>
              <Match when={page() === "diffs"}>
                <Sections sections={SETTINGS_SECTIONS.diffs} />
              </Match>
              <Match when={page() === "threads"}>
                <Sections sections={SETTINGS_SECTIONS.threads.slice(0, SNOOZE_SECTION_INDEX)} />
                <SettingsSection title="Snooze">
                  <SnoozePresetsRow />
                </SettingsSection>
                <Sections sections={SETTINGS_SECTIONS.threads.slice(SNOOZE_SECTION_INDEX)} />
              </Match>
              <Match when={page() === "worktrees"}>
                <Sections sections={SETTINGS_SECTIONS.worktrees} />
              </Match>
              <Match when={page() === "labs"}>
                <LabsNotice />
                <Sections sections={SETTINGS_SECTIONS.labs} />
              </Match>
              <Match when={page() === "browser"}>
                <Sections sections={SETTINGS_SECTIONS.browser} />
              </Match>
              <Match when={page() === "voice"}>
                <VoiceSetup />
                <Sections sections={SETTINGS_SECTIONS.voice} lastRow={<EngineRows />} />
                <MicrophoneSettings />
              </Match>
              <Match when={page() === "providers"}>
                <Caught
                  fallback={
                    <p class={loading} role="alert">
                      Couldn't load the Providers page. Reload to try again.
                    </p>
                  }
                >
                  <Loading fallback={<p class={loading}>Loading providers…</p>}>
                    <ProvidersSettings />
                  </Loading>
                </Caught>
              </Match>
              <Match when={page() === "projects"}>
                <Shell value={environmentState().Replica.Shell}>
                  <ProjectsPage scope={projectScope()} onScope={setProjectScope} />
                </Shell>
              </Match>
              <Match when={page() === "keybindings"}>
                <KeybindingsSettings jumps={keybindingJumps()} />
              </Match>
              <Match when={environmentState().Local.ArchivePage} keyed>
                {(archive) => <ArchivedThreads state={archive} />}
              </Match>
              <Match when={environmentState().Local.ScheduledTasksPage} keyed>
                {(tasks) => <ScheduledTasksSettings state={tasks} />}
              </Match>
              <Match when={environmentState().Local.AccessPage} keyed>
                {(access) => <AccessSettings state={access} />}
              </Match>
              <Match when={environmentState().Local.DevicesPage} keyed>
                {(devices) => <DevicesSettings state={devices} />}
              </Match>
              <Match when={environmentState().Local.ToolsPage} keyed>
                {(tools) => <ToolsSettings state={tools} />}
              </Match>
              <Match when={environmentState().Local.SourceControlPage} keyed>
                {(sourceControl) => <SourceControlSettings state={sourceControl} />}
              </Match>
              <Match when={environmentState().Local.MaintenancePage} keyed>
                {(maintenance) => <MaintenanceSettings state={maintenance} />}
              </Match>
              <Match when={environmentState().Local.DiagnosticsPage} keyed>
                {(diagnostics) => <DiagnosticsSettings state={diagnostics} />}
              </Match>
              <Match when={environmentState().Local.LicensesPage} keyed>
                {(licenses) => <LicensesSettings state={licenses} />}
              </Match>
              <Match when={page() === "secrets"}>
                <SecretsSettings />
              </Match>
              <Match when={page() === "about"}>
                <AboutSettings />
              </Match>
            </SolidSwitch>
          </div>
        </div>
      </div>
    </div>
  );
}

const SNOOZE_SECTION_INDEX = SETTINGS_SECTIONS.threads.findIndex(
  (entry) => entry.Title === "Usage limits",
);

const SEARCH_ITEMS = settingsSearchItems();
const RESULTS_ID = "settings-search-results";
const resultId = (index: number) => `settings-search-result-${index}`;

/** Where Ctrl+F and "/" stay with what has the focus. */
const OWN_KEYS =
  '[role="dialog"], [aria-modal="true"], [data-slot$="popup"], [data-keybinding-capture]';

// Follows handleKeyDown in SettingsSidebarNav.tsx.
function isSearchShortcut(event: KeyboardEvent): boolean {
  if (event.altKey) return false;
  const keys = resolveEventKeys(event);
  if (event.metaKey || event.ctrlKey) return keys.has("f") && !event.shiftKey;
  const target = event.target;
  const typing =
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
  // A German layout types "/" with Shift, where others type "?" on that key.
  return keys.has("/") && (event.key === "/" || !event.shiftKey) && !typing;
}

function SettingsNav(props: { page: string; onOpen: (item: ISettingsSearchItem) => void }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const environmentState = useEntity(environment);
  const held = useHeld();
  const offers = (id: ISettingsPageId) => offersPage(id, environmentState().Replica.Config ?? null);
  const items = createMemo(() => {
    const capabilities = held()?.Capabilities;
    return SEARCH_ITEMS.filter(
      (item) =>
        offers(item.Page) &&
        (item.Capability === undefined || capabilities?.[item.Capability] === true),
    );
  });
  const results = createMemo(() => searchSettings(items(), query()));
  const searching = () => query().trim() !== "";
  const [searchBox, setSearchBox] = createSignal<HTMLInputElement>();
  // On a narrow window the nav is a rail of icons, and searching spreads it over the page.
  const [compactOpen, setCompactOpen] = createSignal(false);
  let compactButton: HTMLButtonElement | undefined;
  const clearSearch = () => {
    setQuery("");
    setActive(0);
    searchBox()?.focus();
  };
  const focusSearch = () => {
    setCompactOpen(true);
    flush();
    searchBox()?.focus();
    searchBox()?.select();
  };
  const open = (item: ISettingsSearchItem) => {
    setQuery("");
    setCompactOpen(false);
    props.onOpen(item);
    const loaded = item.Page === "providers" ? loadProvidersSettings() : null;
    void dispatch(openView, environment, { Kind: "settings", Page: item.Page })
      .then(() => loaded)
      .then(() => {
        flush();
        scrollToSetting(item.Id);
      });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (!isSearchShortcut(event)) return;
    if (event.target instanceof Element && event.target.closest(OWN_KEYS) !== null) return;
    event.preventDefault();
    focusSearch();
  };
  const onNavKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
    if (query() !== "") clearSearch();
    else if (compactOpen() && window.matchMedia(SIDEBAR_SHEET_QUERY).matches) {
      setCompactOpen(false);
      flush();
      compactButton?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("keydown", onKeyDown);
  onCleanup(() => document.removeEventListener("keydown", onKeyDown));
  return (
    <nav
      class={`flex w-60 flex-none flex-col gap-4 overflow-y-auto border-r px-2 py-3 max-md:overflow-x-hidden ${
        compactOpen()
          ? "max-md:absolute max-md:inset-y-0 max-md:start-0 max-md:z-10 max-md:w-full max-md:bg-background"
          : "max-md:w-14"
      }`}
      aria-label="Settings pages"
      onKeyDown={onNavKeyDown}
      onFocusOut={(event) => {
        // Opening the search removes its own button, which isn't leaving the nav.
        if (event.target === compactButton) return;
        const next = event.relatedTarget;
        if (!searching() && !(next instanceof Node && event.currentTarget.contains(next)))
          setCompactOpen(false);
      }}
      onMouseDown={(event) => {
        // Safari doesn't focus a pressed button, so the blur would fold the nav before the click.
        if (compactOpen() && event.target !== searchBox()) event.preventDefault();
      }}
    >
      <Show when={!compactOpen()}>
        <SidebarMenu class="md:hidden">
          <SidebarMenuItem>
            <SidebarMenuButton
              ref={(element) => {
                compactButton = element;
              }}
              aria-label="Search settings"
              onClick={focusSearch}
            >
              <Icons.Search />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </Show>
      <div
        class={`flex h-8 flex-none items-center gap-2 rounded-lg pr-1 pl-2 text-muted-foreground focus-within:bg-accent hover:bg-accent ${compactOpen() ? "" : "max-md:hidden"}`}
      >
        <Icons.Search />
        <SidebarInput
          ref={setSearchBox}
          class="min-w-0 flex-1"
          type="text"
          placeholder="Search"
          aria-label="Search settings"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={searching() && results().length > 0 ? "true" : "false"}
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            setActive(0);
          }}
          aria-controls={searching() && results().length > 0 ? RESULTS_ID : undefined}
          aria-activedescendant={
            searching() && results()[active()] ? resultId(active()) : undefined
          }
          onFocus={() => setCompactOpen(true)}
          onKeyDown={(event) => {
            if (!searching() || event.isComposing || event.keyCode === 229) return;
            const step = arrowStep(event.key);
            if (step !== null) {
              event.preventDefault();
              const next = stepHighlight(active(), results().length, step) ?? active();
              setActive(next);
              document.getElementById(resultId(next))?.scrollIntoView({ block: "nearest" });
            }
            if (event.key === "Enter") {
              const item = results()[active()];
              if (item !== undefined) open(item);
            }
          }}
        />
        <Show when={searching()} fallback={<Kbd>/</Kbd>}>
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label="Clear settings search"
            onClick={clearSearch}
          >
            <Icons.X class="size-3" />
          </Button>
        </Show>
      </div>
      <Show when={searching()}>
        <Show
          when={results().length > 0}
          fallback={
            <p class="m-0 px-2 py-6 text-center text-[0.75rem] text-muted-foreground" role="status">
              No settings found
            </p>
          }
        >
          <SidebarMenu id={RESULTS_ID} role="listbox" aria-label="Settings search results">
            <For each={results()}>
              {(item, index) => (
                <SidebarMenuItem role="presentation">
                  <SidebarMenuButton
                    id={resultId(index())}
                    role="option"
                    aria-selected={index() === active() ? "true" : "false"}
                    tabindex={-1}
                    size="sm-search-result"
                    isActive={index() === active()}
                    onMouseMove={() => setActive(index())}
                    onClick={() => open(item)}
                  >
                    <Dynamic component={Icons[settingsPageOf(item.Page)?.Icon ?? "Settings2"]} />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-medium text-sidebar-foreground">
                        {item.Title}
                      </span>
                      <span class="block truncate text-2xs text-sidebar-muted-foreground/75">
                        {settingsPageOf(item.Page)?.Label}
                      </span>
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </For>
          </SidebarMenu>
        </Show>
      </Show>
      <Show when={!searching()}>
        <For each={SETTINGS_NAV}>
          {(group) => (
            <div class="flex flex-col gap-0.5">
              <Show when={group.Group}>
                {(title) => (
                  <span
                    class={`px-2 py-1 text-[0.75rem] font-medium text-muted-foreground ${compactOpen() ? "" : "max-md:hidden"}`}
                  >
                    {title()}
                  </span>
                )}
              </Show>
              <SidebarMenu>
                <For each={group.Pages.filter((entry) => offers(entry.Id))}>
                  {(entry) => (
                    <SidebarMenuItem data-tip={entry.Built ? undefined : "Not in this client yet"}>
                      <SidebarMenuButton
                        aria-current={props.page === entry.Id ? "page" : undefined}
                        isActive={props.page === entry.Id}
                        disabled={!entry.Built}
                        onClick={() => {
                          setCompactOpen(false);
                          void dispatch(openView, environment, {
                            Kind: "settings",
                            Page: entry.Id,
                          });
                        }}
                      >
                        <Dynamic component={Icons[entry.Icon]} />
                        <span class={`truncate ${compactOpen() ? "" : "max-md:sr-only"}`}>
                          {entry.Label}
                        </span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )}
                </For>
              </SidebarMenu>
            </div>
          )}
        </For>
      </Show>
    </nav>
  );
}

const section = "flex flex-col gap-2.5";
const sectionHead = "flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4";
const sectionTitle = "m-0 text-[1rem] font-semibold";

export function SettingsSection(props: {
  title: string;
  icon?: JSX.Element;
  titleAction?: JSX.Element;
  action?: JSX.Element;
  description?: string;
  plain?: boolean;
  children: JSX.Element;
}) {
  return (
    <section class={section}>
      <div class={sectionHead}>
        <div class="flex min-w-0 items-center gap-1">
          <h2 class={`${sectionTitle} flex items-center gap-2`}>
            {props.icon}
            {props.title}
          </h2>
          {props.titleAction}
        </div>
        {props.action}
        <Show when={props.description}>
          {(text) => <p class="m-0 w-full text-xs text-muted-foreground">{text()}</p>}
        </Show>
      </div>
      <div
        class={
          props.plain === true
            ? undefined
            : "rounded-xl border border-border/60 bg-card/40 [&>*+*]:border-t"
        }
      >
        {props.children}
      </div>
    </section>
  );
}

export function SettingsRowFrame(props: {
  title: JSX.Element;
  description?: JSX.Element;
  control?: JSX.Element;
  settingId?: string;
  children?: JSX.Element;
}) {
  // Each is resolved once: reading the prop again would build a second copy that never mounts.
  const below = resolveChildren(() => props.children);
  const description = resolveChildren(() => props.description);
  const control = resolveChildren(() => props.control);
  return (
    <div class={below() ? "px-4 pt-3.5" : "px-4 py-3.5"} data-setting-id={props.settingId}>
      <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 max-md:grid-cols-[minmax(0,1fr)]">
        <div>
          <div class="flex flex-wrap items-center gap-2 text-[0.875rem] font-medium">
            {props.title}
          </div>
          <Show when={description()}>
            <p class="mx-0 mt-0.5 mb-0 max-w-2xl text-[0.75rem] leading-[1.45] text-muted-foreground">
              {description()}
            </p>
          </Show>
        </div>
        <Show when={control()}>
          <div class="flex items-center justify-end gap-2 max-md:flex-wrap max-md:justify-start">
            {control()}
          </div>
        </Show>
      </div>
      {below()}
    </div>
  );
}

function useHeld(): () => ISettingsHeld | null {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const painted = useSelect(paintedTheme, environment);
  return () => {
    const client = environmentState().Local.ClientSettings;
    if (client === null) return null;
    const config = environmentState().Replica.Config;
    return {
      Server: config?.settings ?? null,
      Client: client,
      Capabilities: config?.environment?.capabilities ?? null,
      Stage: serverStage(config?.environment?.serverVersion ?? null),
      ThemeShowsArt: themeShowsArt(painted().Id),
      Preferences: environmentState().Local.Preferences,
    };
  };
}

/** A section's rows on their own, for a page that adds rows of its own beside them. */
export function SettingRows(props: { rows: ISettingRow[] }) {
  const held = useHeld();
  return (
    <Show when={held()}>
      {(current) => (
        <For each={shownRows(props.rows, current())}>
          {(row) => <SettingRowView row={row} held={current()} />}
        </For>
      )}
    </Show>
  );
}

export function Sections(props: { sections: ISettingsSection[]; lastRow?: JSX.Element }) {
  const held = useHeld();
  return (
    <Show when={held()} fallback={<p class={loading}>Loading settings…</p>}>
      {(current) => (
        <For each={props.sections}>
          {(section) => {
            const rows = () => shownRows(section.Rows, current());
            const advanced = () => shownRows(section.Advanced, current());
            const unsupported = () => unsupportedNote(section, current());
            return (
              <Show when={rows().length > 0 || advanced().length > 0 || unsupported() !== null}>
                <SettingsSection title={section.Title}>
                  <Show
                    when={unsupported()}
                    fallback={
                      <>
                        <Show when={section.Notice?.(current())}>
                          {(text) => <p class={`${note} py-3.5`}>{text()}</p>}
                        </Show>
                        <For each={rows()}>
                          {(row) => <SettingRowView row={row} held={current()} />}
                        </For>
                        <Show when={section === props.sections.at(-1)}>{props.lastRow}</Show>
                        <Show when={advanced().length > 0}>
                          <AdvancedSettings settingIds={advanced().map((row) => row.Id)}>
                            <For each={advanced()}>
                              {(row) => <SettingRowView row={row} held={current()} />}
                            </For>
                          </AdvancedSettings>
                        </Show>
                      </>
                    }
                  >
                    {(text) => <p class={`${note} py-3.5`}>{text()}</p>}
                  </Show>
                </SettingsSection>
              </Show>
            );
          }}
        </For>
      )}
    </Show>
  );
}

function DescriptionText(props: { text: string }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  return (
    <For each={descriptionParts(props.text)} keyed={false}>
      {(part) => {
        const page = () => settingsPageOf(part().Link ?? "");
        return (
          <SolidSwitch fallback={part().Text}>
            <Match when={/^https?:/.test(part().Link ?? "")}>
              <a
                class={descriptionLink}
                href={part().Link ?? undefined}
                target="_blank"
                rel="noreferrer"
              >
                {part().Text}
              </a>
            </Match>
            <Match when={page()?.Built === true}>
              <button
                type="button"
                class={descriptionLink}
                onClick={() =>
                  void dispatch(openView, environment, {
                    Kind: "settings",
                    Page: part().Link ?? "",
                  })
                }
              >
                {part().Text}
              </button>
            </Match>
          </SolidSwitch>
        );
      }}
    </For>
  );
}

function SettingRowView(props: { row: ISettingRow; held: ISettingsHeld }) {
  return (
    <Show when={props.row.Nested} fallback={<SettingRow row={props.row} held={props.held} />}>
      <div class="pb-2 pl-4">
        <div class="border-l-2 border-border/60">
          <SettingRow row={props.row} held={props.held} />
        </div>
      </div>
    </Show>
  );
}

function SettingRow(props: { row: ISettingRow; held: ISettingsHeld }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const value = () => props.row.Read(props.held);
  // Follows NotificationSettings.tsx: a mode is saved only once the browser allows it.
  const [notice, setNotice] = createSignal<string | null>(null);
  const [requesting, setRequesting] = createSignal(false);
  const chooseNotificationMode = async (next: ISettingValue) => {
    if (!isNotificationMode(next)) return;
    setNotice(null);
    setRequesting(true);
    const refused = await dispatch(chooseNotificationModeAction, environment, next);
    setRequesting(false);
    setNotice(refused ?? null);
  };
  const write = (next: ISettingValue) => {
    if (props.row.Id === "notificationMode") void chooseNotificationMode(next);
    else void dispatch(writeSetting, environment, props.row.Write(next, props.held));
  };
  const resetWrite = () => rowReset(props.row, props.held);
  const serverStored = () => props.row.Write(value() ?? "", props.held).Store === "server";
  // Only availability rebuilds the control, so a change of value keeps its focus.
  const available = createMemo(() => value() !== null);
  const current = () => String(value());
  const control = (): JSX.Element => {
    const control = props.row.Control;
    if (!available()) return <span class={mutedValue}>Unavailable</span>;
    switch (control.Kind) {
      case "switch":
        return (
          <Switch
            checked={value() === true}
            disabled={props.row.Disabled?.(props.held) === true}
            aria-label={props.row.Title}
            onCheckedChange={write}
          />
        );
      case "select": {
        const offered = () => selectOptions(control, props.held);
        const chosen = () => offered().find((option) => option.Value === current());
        return (
          <Select value={current()} disabled={requesting()} onValueChange={write}>
            <SelectTrigger size="sm" class={rowSelect} aria-label={props.row.Title}>
              <Show when={chosen()?.Dots}>
                {(dots) => (
                  <span aria-hidden="true" class="flex shrink-0 gap-1">
                    <For each={dots()}>
                      {(color) => <span class={`size-2 rounded-full ${color}`} />}
                    </For>
                  </span>
                )}
              </Show>
              <SelectValue>{chosen()?.Chosen ?? chosen()?.Label ?? current()}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <For each={offered()}>
                {(option) => (
                  <SelectItem
                    value={option.Value}
                    disabled={option.Disabled?.(props.held) === true}
                  >
                    {option.Label}
                  </SelectItem>
                )}
              </For>
            </SelectPopup>
          </Select>
        );
      }
      case "number":
        return (
          <Input
            size="sm"
            class="w-full sm:w-24"
            type="number"
            min={control.Min}
            max={control.Max}
            aria-label={props.row.Title}
            value={current()}
            onChange={(event) => {
              const input = event.currentTarget;
              const next = input.valueAsNumber;
              if (Number.isInteger(next) && next >= control.Min && next <= control.Max) write(next);
              else input.value = current();
            }}
          />
        );
      case "slider": {
        const share = () => (Number(value()) - control.Min) / (control.Max - control.Min);
        const slider = (
          <div class={`flex w-full items-center gap-3 ${control.PanelPreview ? "" : "sm:w-52"}`}>
            <output
              class={`${control.PanelPreview ? "min-w-16" : "min-w-12"} rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground`}
            >
              {current()}
              {control.Unit}
            </output>
            <input
              class="settings-slider min-w-0 flex-1"
              type="range"
              aria-label={control.Label ?? props.row.Title}
              min={control.Min}
              max={control.Max}
              step={control.Step}
              style={{
                "--settings-slider-progress": `${share() * 100}%`,
                "--settings-slider-fill-offset": `${0.5 - share()}rem`,
              }}
              value={current()}
              onInput={(event) => write(event.currentTarget.valueAsNumber)}
            />
          </div>
        );
        if (control.PanelPreview !== true) return slider;
        return (
          <div class="grid w-full grid-cols-[5rem_minmax(0,1fr)] items-center gap-3 sm:w-auto sm:grid-cols-[7rem_13rem] sm:gap-4">
            <PanelAnimationsPreview duration={Number(value())} />
            {slider}
          </div>
        );
      }
      case "text":
        return (
          <DraftInput
            size="sm"
            class="w-full sm:w-72"
            aria-label={props.row.Title}
            placeholder={control.Placeholder}
            spellcheck="false"
            value={current()}
            resolveEdit={control.Folder === true ? resolvePastedPath : undefined}
            onCommit={write}
          />
        );
      case "days":
        return (
          <RetentionControl
            label={props.row.Title}
            min={control.Min}
            value={typeof value() === "number" ? Number(value()) : null}
            onSave={async (days) => {
              const next = props.row.Write(days ?? RETENTION_OFF, props.held);
              return (
                next.Store === "server" &&
                (await dispatch(saveServerSettings, environment, next.Patch)) === true
              );
            }}
          />
        );
      case "model":
        return <ModelSetting settingKey={control.Key} title={props.row.Title} />;
      case "navigation":
        return <NavigationEntriesMenu hidden={props.held.Preferences.HiddenNavigation} />;
      case "textarea":
        return undefined;
    }
  };
  const below = (): JSX.Element => {
    const control = props.row.Control;
    const current = value();
    if (control.Kind === "textarea" && current !== null)
      return textBox(props.row.Title, control.Placeholder, String(current), write);
    const box = props.row.Below;
    const text = box?.Read(props.held) ?? null;
    if (box === undefined || text === null) return undefined;
    return textBox(
      box.Label,
      box.Placeholder,
      text,
      (next) => void dispatch(writeSetting, environment, box.Write(next)),
    );
  };
  const textBox = (
    label: string,
    placeholder: string,
    text: string,
    save: (next: string) => void,
  ) => (
    <div class="mt-3 max-w-2xl pb-3.5">
      <Textarea
        rows={4}
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onBlur={(event) => {
          if (event.currentTarget.value !== text) save(event.currentTarget.value);
        }}
      />
    </div>
  );
  return (
    <SettingsRowFrame
      title={
        <>
          {props.row.Title}
          <Show when={!props.row.Applied}>
            <Badge
              variant="outline"
              size="sm"
              data-tip={
                serverStored()
                  ? "Saved on the server, but this client has no screen that uses it yet."
                  : "Saved in this browser as stock saves it, but this client doesn't use it yet."
              }
            >
              Not used here yet
            </Badge>
          </Show>
          <Show when={resetWrite()}>
            {(reset) => (
              <ResetButton
                label={props.row.Title.toLowerCase()}
                onClick={() => void dispatch(writeSetting, environment, reset())}
              />
            )}
          </Show>
        </>
      }
      description={
        <>
          <DescriptionText text={notice() ?? rowDescription(props.row, props.held)} />
          <Show when={props.row.Control.Kind === "model" ? props.row.Control.Key : null}>
            {(key) => <ModelSettingNote settingKey={key()} />}
          </Show>
        </>
      }
      settingId={props.row.Id}
      control={control()}
    >
      {below()}
    </SettingsRowFrame>
  );
}

export function ResetButton(props: { label: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost-muted"
      size="icon-micro"
      aria-label={`Reset ${props.label} to default`}
      data-tip="Reset to default"
      onClick={props.onClick}
    >
      <Icons.Undo2 class="size-3" />
    </Button>
  );
}

/** Stock's row, and the only way to the list on a touch screen, which can't right-click the card. */
function ThreadDetailsItemsRow() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const visible = () => detailsVisibility(environmentState().Local.ClientSettings);
  return (
    <SettingsRowFrame
      settingId="threadDetailsItems"
      title={
        <>
          Thread details
          <Show when={!isDefaultVisibility(visible())}>
            <ResetButton
              label="thread details"
              onClick={() =>
                void dispatch(writeSetting, environment, {
                  Store: "client",
                  Patch: RESET_DETAILS_ITEMS,
                })
              }
            />
          </Show>
        </>
      }
      description="Choose what the thread details card shows. On the card, right-click for this list."
      control={
        <ChecklistMenu
          label="Thread details"
          on={DETAILS_ITEMS.filter((item) => visible()[item.Id]).length}
          total={DETAILS_ITEMS.length}
        >
          <ThreadDetailsItemsMenu />
        </ChecklistMenu>
      }
    />
  );
}

/** A button that says how many of a list are on, and opens the list. */
function ChecklistMenu(props: { label: string; on: number; total: number; children: JSX.Element }) {
  const [menu, setMenu] = createSignal<HTMLElement | null>(null);
  const toggle = (trigger: HTMLElement) => setMenu(menu() === null ? trigger : null);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        class="w-full sm:w-40"
        aria-label={`${props.label}: ${props.on} of ${props.total} on`}
        aria-haspopup="menu"
        aria-expanded={menu() === null ? "false" : "true"}
        onClick={(event) => toggle(event.currentTarget)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget;
          openMenuFromKeys(event, () => toggle(trigger));
        }}
      >
        {props.on} of {props.total} on
        <span class="ms-auto">
          <Icons.ChevronDown aria-hidden="true" />
        </span>
      </Button>
      <Presence when={menu()} keyed>
        {(trigger) => (
          <MenuPopup anchor={trigger()} align="end" onClose={() => setMenu(null)}>
            {props.children}
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

const NAVIGATION_ICONS: Partial<Record<INavigationEntry["Id"], typeof Icons.CircleDot>> = {
  pullRequests: Icons.GitPullRequestArrow,
  issues: Icons.CircleDot,
};

function NavigationEntriesMenu(props: { hidden: readonly string[] }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const shown = () => shownNavigation(props.hidden);
  return (
    <ChecklistMenu label="Navigation entries" on={shown().length} total={NAVIGATION_ENTRIES.length}>
      <For each={NAVIGATION_ENTRIES}>
        {(entry) => (
          <MenuCheckboxItem
            checked={shown().includes(entry)}
            onCheckedChange={(checked) =>
              void dispatch(writeSetting, environment, {
                Store: "device",
                Patch: { HiddenNavigation: showNavigation(props.hidden, [entry.Id], checked) },
              })
            }
          >
            <span class="flex items-center gap-2">
              <Dynamic
                component={NAVIGATION_ICONS[entry.Id]}
                aria-hidden="true"
                class="size-3.5 shrink-0 text-muted-foreground"
              />
              {entry.Label}
            </span>
          </MenuCheckboxItem>
        )}
      </For>
    </ChecklistMenu>
  );
}

const loadProvidersSettings = () => import("./ProvidersSettings");
const ProvidersSettings = lazy(loadProvidersSettings);

const ProjectsPage = (props: { scope: string | null; onScope: (projectId: string) => void }) => {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentCurrentProjectId = useSelect(currentProjectId, environment);
  const shell = useProvider(Shell);
  const shellState = useEntity(shell);
  const projects = createMemo(() =>
    Object.values(shellState().Projects).toSorted((left, right) =>
      left.title.localeCompare(right.title),
    ),
  );
  const project = () =>
    shellState().Projects[props.scope ?? environmentCurrentProjectId() ?? ALL_PROJECTS] ?? null;
  const [removing, setRemoving] = createSignal<IWireProject | null>(null);
  const [scopeMenu, setScopeMenu] = createSignal<HTMLElement | null>(null);
  const [scopeQuery, setScopeQuery] = createSignal("");
  const scopeLabel = () => project()?.title ?? ALL_PROJECTS_LABEL;
  const searchable = () => projects().length > SCOPE_SEARCH_THRESHOLD;
  const allMatches = () =>
    ALL_PROJECTS_LABEL.toLowerCase().includes(scopeQuery().trim().toLowerCase());
  const scopeMatches = createMemo(() => {
    const needle = scopeQuery().trim().toLowerCase();
    return projects().filter((entry) =>
      `${entry.title} ${entry.id}`.toLowerCase().includes(needle),
    );
  });
  const openScope = (trigger: HTMLElement) => {
    setScopeQuery("");
    setScopeMenu(trigger);
  };
  return (
    <>
      <div class={`${toolbar} text-muted-foreground`}>
        <span class="shrink-0">Applying settings for</span>
        <Button
          variant="outline"
          size="sm"
          class="min-w-0 max-w-72"
          aria-label={`Project scope: ${scopeLabel()}`}
          aria-haspopup={searchable() ? "listbox" : "menu"}
          aria-expanded="false"
          data-slot={searchable() ? "combobox-trigger" : undefined}
          onClick={(event) => {
            if (scopeMenu() === null) openScope(event.currentTarget);
            else setScopeMenu(null);
          }}
          onKeyDown={(event) => {
            const trigger = event.currentTarget;
            (searchable() ? openComboboxFromKeys : openMenuFromKeys)(event, () =>
              openScope(trigger),
            );
          }}
        >
          <Show when={project()}>{(held) => <ProjectBadge project={held()} size={14} />}</Show>
          <span class="min-w-0 truncate">{scopeLabel()}</span>
          <Icons.ChevronDown
            aria-hidden="true"
            stroke-width={1.75}
            class="-me-0.5 size-3.5 shrink-0 text-muted-foreground opacity-70"
          />
        </Button>
      </div>
      <Presence when={scopeMenu()}>
        {(anchor) => (
          <Show
            when={!searchable()}
            fallback={
              <Combobox value={project()?.id ?? ALL_PROJECTS}>
                <ComboboxPopup anchor={anchor()} class="w-80" onClose={() => setScopeMenu(null)}>
                  <ComboboxSearchInput
                    aria-label="Search projects"
                    placeholder="Search projects"
                    value={scopeQuery()}
                    onInput={(event) => setScopeQuery(event.currentTarget.value)}
                  />
                  <ComboboxEmpty>
                    <Show when={scopeMatches().length === 0 && !allMatches()}>
                      No matches found.
                    </Show>
                  </ComboboxEmpty>
                  <ComboboxList nativeScrollbars>
                    <Show when={allMatches()}>
                      <ComboboxItem
                        value={ALL_PROJECTS}
                        onClick={() => {
                          props.onScope(ALL_PROJECTS);
                          setScopeMenu(null);
                        }}
                      >
                        <span class="min-w-0 flex-1 truncate">{ALL_PROJECTS_LABEL}</span>
                        <Show when={project() === null}>
                          <Icons.Check aria-hidden="true" class="size-3.5 shrink-0" />
                        </Show>
                      </ComboboxItem>
                    </Show>
                    <For each={scopeMatches()}>
                      {(entry) => (
                        <ComboboxItem
                          value={entry.id}
                          onClick={() => {
                            props.onScope(entry.id);
                            setScopeMenu(null);
                          }}
                        >
                          <ProjectBadge project={entry} size={14} />
                          <span class="min-w-0 flex-1">
                            <span class="block truncate">{entry.title}</span>
                          </span>
                          <Show when={entry.id === project()?.id}>
                            <Icons.Check aria-hidden="true" class="size-3.5 shrink-0" />
                          </Show>
                        </ComboboxItem>
                      )}
                    </For>
                  </ComboboxList>
                </ComboboxPopup>
              </Combobox>
            }
          >
            <MenuPopup anchor={anchor()} align="start" onClose={() => setScopeMenu(null)}>
              <div class="w-72 max-w-full">
                <MenuRadioGroup
                  value={project()?.id ?? ALL_PROJECTS}
                  onValueChange={(next) => props.onScope(next)}
                >
                  <MenuRadioItem value={ALL_PROJECTS} closeOnClick label={ALL_PROJECTS_LABEL}>
                    <span class="flex min-w-0 items-center gap-2">
                      <span class="min-w-0 flex-1 truncate">{ALL_PROJECTS_LABEL}</span>
                      <MenuRadioItemIndicator />
                    </span>
                  </MenuRadioItem>
                  <For each={projects()}>
                    {(entry) => (
                      <MenuRadioItem value={entry.id} closeOnClick label={entry.title}>
                        <span class="flex min-w-0 items-center gap-2">
                          <ProjectBadge project={entry} size={14} />
                          <span class="min-w-0 flex-1">
                            <span class="block truncate">{entry.title}</span>
                          </span>
                          <MenuRadioItemIndicator />
                        </span>
                      </MenuRadioItem>
                    )}
                  </For>
                </MenuRadioGroup>
              </div>
            </MenuPopup>
          </Show>
        )}
      </Presence>
      <Show
        when={project()}
        keyed
        fallback={
          <>
            <ChooseProject projects={projects()} onChoose={(id) => props.onScope(id)} />
            <DefaultActions />
          </>
        }
      >
        {(current) => (
          <>
            <SettingsSection title="Project">
              <SettingsRowFrame
                title="Name"
                description="The shared name for this project group in the sidebar and thread lists."
                control={
                  <DraftInput
                    size="sm"
                    class="w-full sm:w-64"
                    aria-label="Project name"
                    value={current.title}
                    onCommit={(next) => {
                      const title = next.trim();
                      if (title === "") {
                        toastManager.add({
                          type: "warning",
                          title: "Project title cannot be empty",
                        });
                      } else if (title !== current.title) {
                        void dispatch(projectCommand, environment, current.id, {
                          Kind: "rename",
                          Title: title,
                        });
                      }
                    }}
                  />
                }
              />
              <ProjectIconRow project={current} />
              <SettingsRowFrame
                title="Pin"
                description="Pinned projects come first in project pickers."
                control={
                  <Switch
                    checked={current.pinnedAt != null}
                    aria-label="Pin project"
                    onCheckedChange={(pinned) =>
                      void dispatch(projectCommand, environment, current.id, {
                        Kind: pinned ? "pin" : "unpin",
                      })
                    }
                  />
                }
              />
              <SettingsRowFrame
                title="Archive"
                description={
                  current.archivedAt != null
                    ? "Hidden from project pickers. Threads and files are kept."
                    : "Hides the project from project pickers. Threads and files are kept."
                }
                control={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void dispatch(projectCommand, environment, current.id, {
                        Kind: current.archivedAt != null ? "unarchive" : "archive",
                      })
                    }
                  >
                    {current.archivedAt != null ? "Unarchive" : "Archive"}
                  </Button>
                }
              />
            </SettingsSection>
            <ProjectDefaults project={current} />
            <ProjectRepositories project={current} />
            <ProjectWorktreeLayout project={current} />
            <ProjectCheckouts project={current} />
            <SettingsSection title="Danger">
              <SettingsRowFrame
                title="Remove project"
                description="Removes this project and its threads from this environment."
                control={
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    onClick={() => setRemoving(current)}
                  >
                    Remove
                  </Button>
                }
              />
            </SettingsSection>
          </>
        )}
      </Show>
      <Presence when={removing()} keyed>
        {(target) => <RemoveProjectDialog project={target()} onClose={() => setRemoving(null)} />}
      </Presence>
    </>
  );
};
