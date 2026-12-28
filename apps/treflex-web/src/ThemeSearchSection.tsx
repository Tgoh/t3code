// Follows apps/web/src/components/settings/ThemeSearchSection.tsx.
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { OpenVsxThemeExtension, OpenVsxThemeSort } from "@t3tools/shared/openVsxThemes";
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { ExternalLink, PackagePlus, Palette, Search } from "./icons";
import { SourceControlIcon } from "./sourceControlIcon";
import { installCollection } from "./ThemeLibrary";
import ThemeSearch, { downloadThemes, NO_THEME_SEARCH, searchThemes } from "./ThemeSearch";
import { Alert, AlertDescription } from "./ui/Alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button, buttonVariants } from "./ui/Button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { Presence } from "./ui/Presence";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/Select";
import { Spinner } from "./ui/Spinner";

const SUGGESTED = ["Dracula", "Catppuccin", "Nord", "Tokyo Night"];

const SORTS: readonly { Value: OpenVsxThemeSort; Label: string }[] = [
  { Value: "downloadCount", Label: "Most downloaded" },
  { Value: "rating", Label: "Best rated" },
  { Value: "timestamp", Label: "Newest" },
  { Value: "relevance", Label: "Most relevant" },
];

const downloads = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Finds and installs a community theme. It stays usable while a theme downloads, but for installs. */
export function ThemeSearchSection(props: {
  onInstalled: (themes: readonly ThemeDefinition[], updated: boolean) => void;
}) {
  const id = createUniqueId();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const held = useProvider(ThemeSearch, () => ({ ...NO_THEME_SEARCH }));
  const heldState = useEntity(held);
  const dispatch = useDispatch();
  const searching = useInFlight(searchThemes, () => heldState());
  const [query, setQuery] = createSignal("");
  const [sort, setSort] = createSignal<OpenVsxThemeSort>("downloadCount");
  const [refusal, setRefusal] = createSignal<string | null>(null);
  const [updating, setUpdating] = createSignal<OpenVsxThemeExtension | null>(null);
  let closed = false;
  onCleanup(() => {
    closed = true;
  });

  const search = (text: string, by: OpenVsxThemeSort, now = false) => {
    setRefusal(null);
    void dispatch(searchThemes, held, { Text: text, Sort: by }, now);
  };
  const type = (text: string) => {
    setQuery(text);
    search(text, sort());
  };
  const busy = () => heldState().Installing !== null;
  const installed = (extension: OpenVsxThemeExtension) =>
    environmentState().Local.Themes.Saved.filter(
      (theme) => theme.collection?.id === extension.collectionId,
    );
  const install = async (extension: OpenVsxThemeExtension) => {
    const before = JSON.parse(JSON.stringify(installed(extension))) as ThemeDefinition[];
    setRefusal(null);
    const themes = await dispatch(downloadThemes, held, extension);
    if (closed || themes === undefined) return;
    if (themes !== null) {
      const failure = await dispatch(
        installCollection,
        environment,
        extension.collectionId,
        themes,
        before,
      );
      if (closed || failure === undefined) return;
      if (failure === null) {
        props.onInstalled(themes, before.length > 0);
        return;
      }
      setRefusal(failure);
    }
    // What was typed during the download is searched for now.
    const shown = heldState().Shown;
    if (shown !== null && (shown.Text !== query().trim() || shown.Sort !== sort()))
      void dispatch(searchThemes, held, { Text: query(), Sort: sort() }, false);
  };
  const error = () => refusal() ?? heldState().Error;
  const status = () => {
    if (searching()) return "Searching themes...";
    const count = heldState().Results?.length;
    if (count === undefined) return "";
    return `${count} supported ${count === 1 ? "theme" : "themes"} found.`;
  };

  return (
    <section class="space-y-3" aria-labelledby={id}>
      <div>
        <h3 class="m-0 text-sm font-medium" id={id}>
          Search community themes
        </h3>
        <p class="mx-0 mt-0.5 mb-0 text-xs text-muted-foreground">
          Find open-source themes from Open VSX.
        </p>
      </div>
      <InputGroup>
        <InputGroupAddon>
          <Show when={searching()} fallback={<Search aria-hidden="true" />}>
            <Spinner aria-hidden="true" />
          </Show>
        </InputGroupAddon>
        <InputGroupInput
          type="text"
          role="searchbox"
          size="lg"
          enterkeyhint="search"
          aria-label="Search Open VSX themes"
          placeholder="Search themes..."
          value={query()}
          onInput={(event) => type(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === "Escape" && (query() !== "" || event.repeat)) {
              // Prevented, the key doesn't also close the dialog.
              event.preventDefault();
              event.stopPropagation();
              type("");
            }
            if (event.key === "Enter" && !searching() && !busy()) search(query(), sort(), true);
          }}
        />
      </InputGroup>

      <Show when={!searching() || heldState().Results !== null}>
        <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex min-w-0 flex-wrap items-center gap-1.5">
            <p class="m-0 text-xs text-muted-foreground">Popular</p>
            <For each={SUGGESTED}>
              {(suggestion) => (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy()}
                  onClick={() => {
                    if (query().trim() === suggestion) search(suggestion, sort(), true);
                    else type(suggestion);
                  }}
                >
                  {suggestion}
                </Button>
              )}
            </For>
          </div>
          <Show when={(heldState().Results?.length ?? 0) > 0}>
            <div class="flex shrink-0 items-center justify-end gap-2">
              <p class="m-0 text-xs text-muted-foreground">Sort</p>
              <Select
                value={sort()}
                disabled={busy()}
                onValueChange={(value) => {
                  const next = SORTS.find((option) => option.Value === value)?.Value;
                  if (next === undefined) return;
                  setSort(next);
                  search(query(), next);
                }}
              >
                <SelectTrigger size="sm" class="w-40" aria-label="Sort themes">
                  <SelectValue>
                    {SORTS.find((option) => option.Value === sort())?.Label}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <For each={SORTS}>
                    {(option) => <SelectItem value={option.Value}>{option.Label}</SelectItem>}
                  </For>
                </SelectPopup>
              </Select>
            </div>
          </Show>
        </div>
      </Show>

      <div class="sr-only" role="status">
        {status()}
      </div>

      <Show when={error()}>
        {(text) => (
          <Alert variant="error" role="status" aria-live="polite">
            <AlertDescription>{text()}</AlertDescription>
          </Alert>
        )}
      </Show>

      <Show
        when={heldState().Results}
        fallback={
          <Show when={searching()}>
            <div class="flex min-h-20 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Spinner size="md" /> Searching themes...
            </div>
          </Show>
        }
      >
        {(results) => (
          <Show
            when={results().length > 0}
            fallback={
              <div class="flex min-h-40 flex-col items-center justify-center rounded-2xl border border-dashed text-center">
                <p class="m-0 text-sm font-medium">No supported open-source themes found</p>
                <p class="mx-0 mt-1 mb-0 text-xs text-muted-foreground">Try a broader search.</p>
              </div>
            }
          >
            <div class="grid gap-2 sm:grid-cols-2">
              <For each={results()} keyed={(extension) => extension.id}>
                {(extension) => (
                  <ExtensionCard
                    extension={extension()}
                    installed={installed(extension()).length > 0}
                    installing={heldState().Installing === extension().id}
                    disabled={busy()}
                    onInstall={() => {
                      if (installed(extension()).length > 0) setUpdating(extension());
                      else void install(extension());
                    }}
                  />
                )}
              </For>
            </div>
          </Show>
        )}
      </Show>

      <Presence when={updating()} keyed>
        {(extension) => (
          <AlertDialog onClose={() => setUpdating(null)}>
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>Update “{extension().name}”?</AlertDialogTitle>
                <AlertDialogDescription>
                  This replaces its installed variants, including any local edits. Variants no
                  longer in the extension will be removed.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
                <Button
                  onClick={() => {
                    const chosen = extension();
                    setUpdating(null);
                    void install(chosen);
                  }}
                >
                  Update theme
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        )}
      </Presence>
    </section>
  );
}

function sourceKind(url: string): string | null {
  const host = URL.canParse(url) ? new URL(url).hostname.toLowerCase() : null;
  return host === null ? null : (sourceControlClients.findByPublicDomain(host)?.kind ?? null);
}

function ExtensionCard(props: {
  extension: OpenVsxThemeExtension;
  installed: boolean;
  installing: boolean;
  disabled: boolean;
  onInstall: () => void;
}) {
  const [iconFailed, setIconFailed] = createSignal(false);
  const icon = () => (iconFailed() ? null : props.extension.iconUrl);
  const verb = () =>
    props.installed
      ? props.installing
        ? "Updating"
        : "Update"
      : props.installing
        ? "Installing"
        : "Install";
  return (
    <article class="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card/60 p-3 transition-colors hover:bg-accent/20">
      <div class="flex min-w-0 gap-3">
        <div class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
          <Show when={icon()} fallback={<Palette class="size-4" />}>
            {(url) => (
              <img
                alt=""
                class="size-full object-cover"
                loading="lazy"
                referrerpolicy="no-referrer"
                src={url()}
                onError={() => setIconFailed(true)}
              />
            )}
          </Show>
        </div>
        <div class="min-w-0 flex-1">
          <h4 dir="auto" class="m-0 truncate text-sm font-medium">
            {props.extension.name}
          </h4>
          <p class="m-0 truncate text-xs text-muted-foreground">
            {props.extension.publisher} · {downloads.format(props.extension.downloadCount)}{" "}
            {props.extension.downloadCount === 1 ? "download" : "downloads"}
          </p>
        </div>
      </div>
      <p dir="auto" class="m-0 line-clamp-2 min-h-8 text-xs leading-4 text-muted-foreground">
        {props.extension.description || "A community color theme for your editor."}
      </p>
      <div class="mt-auto flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <Show when={props.extension.sourceUrl}>
            {(url) => (
              <a
                class={buttonVariants({ variant: "ghost-muted", size: "icon-micro" })}
                href={url()}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={`View source for ${props.extension.name}`}
              >
                <Show when={sourceKind(url())} fallback={<ExternalLink class="size-3.5" />}>
                  {(kind) => <SourceControlIcon kind={kind()} class="size-3.5" />}
                </Show>
              </a>
            )}
          </Show>
        </div>
        <Button
          size="xs"
          variant="outline"
          aria-label={`${verb()} ${props.extension.name}`}
          disabled={props.disabled}
          onClick={() => props.onInstall()}
        >
          <Show
            when={props.installing}
            fallback={
              <Show when={props.installed} fallback={<PackagePlus />}>
                <RefreshIcon />
              </Show>
            }
          >
            <Spinner />
          </Show>
          {props.installing ? `${verb()}...` : verb()}
        </Button>
      </div>
    </article>
  );
}
