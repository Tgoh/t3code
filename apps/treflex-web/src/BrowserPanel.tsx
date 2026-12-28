import type { PreviewAppearancePreference, PreviewSessionSnapshot } from "@t3tools/contracts";
import {
  DEFAULT_BROWSER_PROFILE_ID,
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  FILL_PREVIEW_VIEWPORT,
} from "@t3tools/contracts";
import {
  isPreviewUrlNormalizationError,
  normalizePreviewUrl,
  previewPdfAssetUrl,
  resolveAddressBarInput,
  resolveSearchUrlTemplate,
} from "@t3tools/shared/preview";
import type { JSX } from "@solidjs/web";
import { createSignal, For, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import Browser, {
  adjustBrowserTab,
  browserDefaults,
  recordVisit,
  resizeBrowserTab,
  tabUrl,
} from "./Browser";
import { BrowserDeviceToolbar } from "./BrowserDeviceToolbar";
import { BrowserPage, copyPageText, offerDownload } from "./BrowserPage";
import { BrowserStart, NotLoaded } from "./BrowserStart";
import { createBrowserStream } from "./browserStream";
import { DEVICE_TOOLBAR_HEIGHT, lockedRatio, stepZoom, viewportInside } from "./browserViewport";
import Environment from "./Environment";
import {
  ArrowLeft,
  ArrowRight,
  EllipsisVertical,
  ExternalLink,
  Minus,
  PictureInPicture2,
  Plus,
  RotateCcw,
} from "./icons";
import { useNavigation } from "./navigation";
import { BROWSER_COMMAND_EVENT } from "./shortcuts";
import ThreadSession, { floatBrowserTab, openBrowserTab, showBrowserTab } from "./ThreadSession";
import { Badge } from "./ui/Badge";
import { Button, buttonVariants } from "./ui/Button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { toastManager } from "./ui/toastStore";

const COLOR_SCHEMES: readonly { Id: PreviewAppearancePreference; Label: string }[] = [
  { Id: "system", Label: "System" },
  { Id: "light", Label: "Light" },
  { Id: "dark", Label: "Dark" },
];

/** What typing an address needs, whether it goes to this tab or a new one. */
function useAddress(open: (url: string) => void) {
  const environmentState = useEntity(useProvider(Environment));
  const opening = (resolve: () => string) => {
    let url: string;
    try {
      url = resolve();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Could not open this address",
        description: isPreviewUrlNormalizationError(error)
          ? "Enter an http or https URL."
          : "An error occurred.",
      });
      return;
    }
    open(url);
  };
  const template = () => {
    const settings = environmentState().Local.ClientSettings;
    return settings === null ? undefined : resolveSearchUrlTemplate(settings);
  };
  return {
    submit: (text: string) => opening(() => resolveAddressBarInput(text, template())),
    open: (url: string) => opening(() => normalizePreviewUrl(url)),
  };
}

function AddressBar(props: {
  url: string;
  disabled: boolean;
  fieldRef: (element: HTMLInputElement) => void;
  onSubmit: (text: string) => void;
}) {
  const [draft, setDraft] = createSignal<string | null>(null);
  let field: HTMLInputElement | undefined;
  return (
    <form
      class="flex min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        const text = field?.value.trim() ?? "";
        if (text === "") return;
        props.onSubmit(text);
        field?.blur();
      }}
    >
      <InputGroup variant="ghost" class="group/address h-7 flex-1">
        <InputGroupInput
          ref={(element) => {
            field = element;
            props.fieldRef(element);
          }}
          value={draft() ?? props.url}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onFocus={(event) => {
            const input = event.currentTarget;
            setDraft(props.url);
            queueMicrotask(() => input.select());
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(event) => {
            const composing = event.isComposing || event.keyCode === 229;
            if (composing && event.key === "Enter") event.preventDefault();
            if (composing || event.key !== "Escape") return;
            event.preventDefault();
            event.currentTarget.blur();
          }}
          placeholder="Search or enter URL"
          aria-label="Search or enter URL"
          enterkeyhint="go"
          autocapitalize="off"
          autocomplete="off"
          spellcheck={false}
          disabled={props.disabled}
          size="sm"
        />
        <Show when={draft() === null && props.url !== ""}>
          <InputGroupAddon align="inline-end">
            <span class="pointer-events-none flex opacity-0 transition-opacity group-hover/address:pointer-events-auto group-hover/address:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
              <a
                class={buttonVariants({ variant: "ghost", size: "icon-xs" })}
                href={props.url}
                target="_blank"
                rel="noopener"
                aria-label="Open in system browser"
                data-tip="Open in system browser"
              >
                <ExternalLink />
              </a>
            </span>
          </InputGroupAddon>
        </Show>
      </InputGroup>
    </form>
  );
}

function ChromeButton(props: {
  label: string;
  disabled: boolean;
  /** The pointer or the keyboard is on it, so a press may follow. */
  onReach?: () => void;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      disabled={props.disabled}
      aria-label={props.label}
      data-tip={props.label}
      onPointerEnter={() => props.onReach?.()}
      onFocus={() => props.onReach?.()}
      onClick={() => props.onClick()}
    >
      {props.children}
    </Button>
  );
}

// Follows PreviewChromeRow in apps/web/src/components/preview/PreviewChromeRow.tsx.
function ChromeRow(props: {
  tab: PreviewSessionSnapshot;
  url: string;
  loading: boolean;
  /** The page takes no orders from here: another viewer or an agent has it, or it isn't connected. */
  locked: boolean;
  fieldRef: (element: HTMLInputElement) => void;
  onHistory: (delta: -1 | 1) => void;
  onReload: () => void;
  onStop: () => void;
  onSubmit: (text: string) => void;
  children?: JSX.Element;
}) {
  const defaults = useSelect(browserDefaults, useProvider(Browser));
  const profileId = () => props.tab.profileId ?? DEFAULT_BROWSER_PROFILE_ID;
  return (
    <div class="relative">
      <div
        class="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-2"
        data-surface-subheader
      >
        <div class="flex items-center gap-0.5" role="group" aria-label="Navigation">
          <ChromeButton
            label="Back"
            disabled={props.locked || !props.tab.canGoBack}
            onClick={() => props.onHistory(-1)}
          >
            <ArrowLeft />
          </ChromeButton>
          <ChromeButton
            label="Forward"
            disabled={props.locked || !props.tab.canGoForward}
            onClick={() => props.onHistory(1)}
          >
            <ArrowRight />
          </ChromeButton>
          <ChromeButton
            label={props.loading ? "Stop" : "Refresh"}
            disabled={props.locked || props.url === ""}
            onClick={() => (props.loading ? props.onStop() : props.onReload())}
          >
            <RefreshIcon refreshing={props.loading} />
          </ChromeButton>
        </div>
        <Show when={profileId() !== defaults().ProfileId}>
          <Badge variant="outline" class="max-w-28" data-tip={profileName(defaults(), profileId())}>
            <span class="truncate" dir="auto">
              {profileName(defaults(), profileId())}
            </span>
          </Badge>
        </Show>
        <AddressBar
          url={props.url}
          disabled={props.locked}
          fieldRef={props.fieldRef}
          onSubmit={props.onSubmit}
        />
        {props.children}
      </div>
      <div
        aria-hidden="true"
        data-loading={props.loading ? "true" : "false"}
        class="preview-loading-progress pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 w-full origin-left rounded-r-full bg-primary"
        style={{ "box-shadow": "0 0 6px 1px var(--color-ring)" }}
      />
    </div>
  );
}

const profileName = (
  defaults: { Profiles: readonly { id: string; name: string }[] },
  id: string,
): string => defaults.Profiles.find((held) => held.id === id)?.name ?? "Removed profile";

// Follows apps/web/src/components/preview/PreviewMoreMenu.tsx.
function MoreMenu(props: {
  tab: PreviewSessionSnapshot;
  onZoom: (direction: -1 | 0 | 1) => void;
  onToggleToolbar: () => void;
}) {
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [open, setOpen] = createSignal(false);
  const browser = useProvider(Browser);
  const defaults = useSelect(browserDefaults, browser);
  const dispatch = useDispatch();
  const adjust = (change: Parameters<typeof adjustBrowserTab>[2]) =>
    void dispatch(adjustBrowserTab, browser, props.tab.tabId, change);
  const sized = () => (props.tab.viewport ?? FILL_PREVIEW_VIEWPORT)._tag !== "fill";
  const zoom = () => Math.round((props.tab.zoomFactor ?? DEFAULT_PREVIEW_ZOOM_FACTOR) * 100);
  return (
    <>
      <Button
        ref={setButton}
        variant="ghost"
        size="icon-xs"
        aria-label="Preview menu"
        aria-haspopup="menu"
        aria-expanded="false"
        data-tip="More"
        onClick={() => setOpen((held) => !held)}
        onKeyDown={(event) => openMenuFromKeys(event, () => setOpen(true))}
      >
        <EllipsisVertical />
      </Button>
      <Presence when={open() && button()}>
        {(anchor) => (
          <MenuPopup anchor={anchor()} align="end" sideOffset={6} onClose={() => setOpen(false)}>
            <MenuItem onClick={() => adjust({ hardReload: true })}>Hard reload</MenuItem>
            <MenuItem onClick={() => props.onToggleToolbar()}>
              {sized() ? "Hide device toolbar" : "Show device toolbar"}
            </MenuItem>
            <MenuSub>
              <MenuSubTrigger>Appearance</MenuSubTrigger>
              <MenuSubPopup>
                <MenuRadioGroup
                  value={props.tab.colorScheme ?? "system"}
                  onValueChange={(value) => {
                    const scheme = COLOR_SCHEMES.find((held) => held.Id === value);
                    if (scheme !== undefined) adjust({ colorScheme: scheme.Id });
                  }}
                >
                  <For each={COLOR_SCHEMES}>
                    {(scheme) => <MenuRadioItem value={scheme.Id}>{scheme.Label}</MenuRadioItem>}
                  </For>
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
            <MenuSeparator />
            <MenuItem closeOnClick={false}>
              <span class="flex-1">Zoom</span>
              <span class="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon-xs"
                  aria-label="Zoom out"
                  onClick={() => props.onZoom(-1)}
                >
                  <Minus />
                </Button>
                <span class="min-w-12 text-center text-xs text-muted-foreground tabular-nums">
                  {zoom()}%
                </span>
                <Button
                  variant="outline"
                  size="icon-xs"
                  aria-label="Zoom in"
                  onClick={() => props.onZoom(1)}
                >
                  <Plus />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Reset zoom"
                  onClick={() => props.onZoom(0)}
                >
                  <RotateCcw />
                </Button>
              </span>
            </MenuItem>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>
                <span class="block max-w-64 truncate">
                  Profile:{" "}
                  {profileName(defaults(), props.tab.profileId ?? DEFAULT_BROWSER_PROFILE_ID)}
                </span>
              </MenuGroupLabel>
              <MenuItem onClick={() => adjust({ clear: "cookies" })}>Clear cookies</MenuItem>
              <MenuItem onClick={() => adjust({ clear: "cache" })}>Clear cache</MenuItem>
            </MenuGroup>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

/** Runs the browser shortcuts while this tab is on screen. */
function onBrowserCommand(run: (command: string) => void) {
  onSettled(() => {
    const onCommand = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      event.preventDefault();
      run(event.detail);
    };
    window.addEventListener(BROWSER_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(BROWSER_COMMAND_EVENT, onCommand);
  });
}

function ServerTab(props: { tab: PreviewSessionSnapshot }) {
  const session = useProvider(ThreadSession);
  const browser = useProvider(Browser);
  const browserState = useEntity(browser);
  const defaults = useSelect(browserDefaults, browser);
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const [settled, setSettled] = createSignal(false);
  const [chosenRatio, setRatio] = createSignal<number | null>(null);
  let addressField: HTMLInputElement | undefined;
  let body: HTMLDivElement | undefined;

  const tabId = untrack(() => props.tab.tabId);
  const stream = createBrowserStream({
    ThreadId: untrack(browserState).ThreadId,
    TabId: tabId,
    AppTakes: (event) => navigation.command(event) !== null,
    OnSettled: () => setSettled(true),
    OnPopup: (popupId) => void dispatch(showBrowserTab, session, popupId),
    OnClipboard: (text) => void copyPageText(text),
    OnDownload: offerDownload,
  });

  const status = () => props.tab.navStatus;
  const url = () => tabUrl(props.tab) ?? "";
  const failed = () => {
    const held = status();
    return held._tag === "LoadFailed" ? held : null;
  };
  const covered = () => status()._tag === "Idle" || failed() !== null;
  const locked = () => stream.control()?.controller !== "you";
  const loading = () => status()._tag === "Loading" || (!covered() && !settled());
  const viewport = () => props.tab.viewport ?? FILL_PREVIEW_VIEWPORT;
  const sized = () => {
    const held = viewport();
    return held._tag === "fill" ? null : held;
  };
  const ratio = () => lockedRatio(chosenRatio(), viewport());
  const reload = () => stream.send({ type: "reload" });

  const address = useAddress((next) => {
    if (locked()) return;
    stream.send({ type: "navigate", url: next });
    void dispatch(recordVisit, browser, tabId, next);
  });
  const zoom = (direction: -1 | 0 | 1) => {
    const held = props.tab.zoomFactor ?? DEFAULT_PREVIEW_ZOOM_FACTOR;
    const next = stepZoom(held, direction);
    if (next !== held) void dispatch(adjustBrowserTab, browser, tabId, { zoomFactor: next });
  };
  const resize = async (next: Parameters<typeof resizeBrowserTab>[2]) =>
    (await dispatch(resizeBrowserTab, browser, tabId, next)) === true;
  const toggleToolbar = () => {
    const preferred = defaults().Viewport;
    const box = body?.getBoundingClientRect();
    if (sized() !== null) void resize(FILL_PREVIEW_VIEWPORT);
    else if (preferred._tag !== "fill") void resize(preferred);
    else if (box !== undefined)
      void resize(viewportInside(box, props.tab.zoomFactor ?? DEFAULT_PREVIEW_ZOOM_FACTOR));
  };
  onBrowserCommand((command) => {
    switch (command) {
      case "preview.refresh":
        return reload();
      case "preview.focusUrl":
        return addressField?.focus();
      case "preview.zoomIn":
        return zoom(1);
      case "preview.zoomOut":
        return zoom(-1);
      case "preview.resetZoom":
        return zoom(0);
      case "preview.find":
        toastManager.add({
          type: "info",
          title: "Find on page isn't available for this page",
        });
    }
  });

  return (
    <>
      <ChromeRow
        tab={props.tab}
        url={url()}
        loading={loading()}
        locked={locked()}
        fieldRef={(element) => {
          addressField = element;
        }}
        onHistory={(delta) => stream.send({ type: "history", delta })}
        onReload={reload}
        onStop={() => stream.send({ type: "stopLoading" })}
        onSubmit={address.submit}
      >
        <ChromeButton
          label="Float preview over chat"
          disabled={covered()}
          onReach={() => void import("./BrowserFloat").catch(() => {})}
          onClick={() => void dispatch(floatBrowserTab, session, tabId)}
        >
          <PictureInPicture2 />
        </ChromeButton>
        <MoreMenu tab={props.tab} onZoom={zoom} onToggleToolbar={toggleToolbar} />
      </ChromeRow>
      <div
        ref={(element) => {
          body = element;
        }}
        class="relative min-h-0 flex-1 overflow-hidden"
      >
        <Show when={!covered() && sized()}>
          {(held) => (
            <BrowserDeviceToolbar
              viewport={held()}
              ratio={ratio()}
              onRatio={setRatio}
              onResize={resize}
            />
          )}
        </Show>
        {/* The stream stays connected under the empty page, so an address picked there reaches it. */}
        <div
          class={`absolute inset-x-0 bottom-0 ${covered() ? "invisible" : ""}`}
          style={{ top: sized() === null ? "0px" : `${DEVICE_TOOLBAR_HEIGHT}px` }}
        >
          <BrowserPage
            stream={stream}
            pdfUrl={status()._tag === "Success" ? previewPdfAssetUrl(url(), location.origin) : null}
          />
        </div>
        <Switch>
          <Match when={status()._tag === "Idle"}>
            <BrowserStart onOpen={address.open} />
          </Match>
          <Match when={failed()}>
            {(page) => <NotLoaded page={page()} tabId={tabId} onReload={reload} />}
          </Match>
        </Switch>
      </div>
    </>
  );
}

/** A tab whose page runs in the desktop app, where only its address can be seen from here. */
function DesktopTab(props: { tab: PreviewSessionSnapshot }) {
  const session = useProvider(ThreadSession);
  const dispatch = useDispatch();
  let addressField: HTMLInputElement | undefined;
  const address = useAddress((url) => void dispatch(openBrowserTab, session, { Url: url }));
  onBrowserCommand((command) => {
    if (command === "preview.focusUrl") addressField?.focus();
  });
  return (
    <>
      <ChromeRow
        tab={{ ...props.tab, canGoBack: false, canGoForward: false }}
        url={tabUrl(props.tab) ?? ""}
        loading={false}
        locked={false}
        fieldRef={(element) => {
          addressField = element;
        }}
        onHistory={() => {}}
        onReload={() => {}}
        onStop={() => {}}
        onSubmit={address.submit}
      />
      <div class="relative min-h-0 flex-1 overflow-hidden">
        <Show
          when={props.tab.navStatus._tag !== "Idle"}
          fallback={<BrowserStart onOpen={address.open} />}
        >
          <div class="flex h-full items-center justify-center p-8 text-center">
            <p class="max-w-sm text-sm text-muted-foreground">
              This tab is open in the T3 Code desktop app.
            </p>
          </div>
        </Show>
      </div>
    </>
  );
}

// Follows apps/web/src/components/preview/PreviewView.tsx, for a tab whose browser runs on the server.
/** A browser tab. Its page streams only while this is on screen. */
export default function BrowserPanel(props: { tabId: string }) {
  const sessionState = useEntity(useProvider(ThreadSession));
  const tab = () => sessionState().Browser.Tabs[props.tabId];
  return (
    <Browser value={sessionState().Browser}>
      <div class="flex min-h-0 flex-1 flex-col bg-background" data-preview-view>
        <Show when={tab()}>
          {(held) => (
            <Show when={held().runtime === "server"} fallback={<DesktopTab tab={held()} />}>
              <ServerTab tab={held()} />
            </Show>
          )}
        </Show>
      </div>
    </Browser>
  );
}
