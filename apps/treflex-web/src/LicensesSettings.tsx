import {
  filterThirdPartyLicenseEntries,
  formatLicenseBundles,
  thirdPartyLicenseEntryKey,
} from "@t3tools/shared/thirdPartyLicenses";
import { createMemo, createSignal, flush, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { ChevronRight, ExternalLink, Search } from "./icons";
import type { ILicenseEntry } from "./Infrastructure/licenses";
import LicensesPage, { type ILicensesPage, loadLicenses } from "./LicensesPage";
import { SettingsSection } from "./SettingsView";
import { Button, buttonVariants } from "./ui/Button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/Collapsible";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";

// Follows apps/web/src/components/settings/OpenSourceLicenses.tsx.
export function LicensesSettings(props: { state: ILicensesPage }) {
  return (
    <LicensesPage value={props.state}>
      <Notices />
    </LicensesPage>
  );
}

function Notices() {
  const page = useProvider(LicensesPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const loading = useInFlight(loadLicenses, () => pageState());
  const [query, setQuery] = createSignal("");
  const [openKey, setOpenKey] = createSignal<string | null>(null);
  const entries = () => pageState().Entries;
  const found = createMemo(() => filterThirdPartyLicenseEntries(entries() ?? [], query()));
  const failure = () => (loading() ? null : pageState().Failure);
  return (
    <SettingsSection
      title="Third-party notices"
      action={
        <Show when={entries()}>
          {(all) => (
            <HeaderAction
              query={query()}
              onQueryChange={setQuery}
              found={found().length}
              total={all().length}
            />
          )}
        </Show>
      }
    >
      <Show
        when={entries()}
        fallback={
          <Show
            when={failure()}
            fallback={
              <p class="m-0 px-3 py-5 text-sm/6 text-muted-foreground sm:px-4">
                Loading open-source notices…
              </p>
            }
          >
            {(message) => (
              <div class="flex flex-col items-start gap-3 px-3 py-5 sm:px-4">
                <div class="flex flex-col gap-1">
                  <h3 class="m-0 text-sm font-medium text-foreground">
                    Open-source notices are unavailable
                  </h3>
                  <p class="m-0 max-w-[70ch] text-pretty text-xs leading-normal text-muted-foreground/80">
                    {message()}
                  </p>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void dispatch(loadLicenses, page)}
                >
                  Try again
                </Button>
              </div>
            )}
          </Show>
        }
      >
        <div class="text-base sm:text-sm">
          <For
            each={found()}
            fallback={
              <p class="m-0 px-3 py-8 text-center text-sm/6 text-muted-foreground sm:px-4">
                No licenses match that search.
              </p>
            }
          >
            {(entry) => {
              const key = thirdPartyLicenseEntryKey(entry);
              return (
                <NoticeRow
                  entry={entry}
                  open={openKey() === key}
                  onOpenChange={(open) => setOpenKey(open ? key : null)}
                />
              );
            }}
          </For>
        </div>
      </Show>
    </SettingsSection>
  );
}

function NoticeRow(props: {
  entry: ILicenseEntry;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Collapsible open={props.open} onOpenChange={props.onOpenChange}>
      <article>
        <div class="flex min-h-10 items-center hover:bg-muted/35 sm:min-h-9">
          <CollapsibleTrigger class="group flex min-h-10 min-w-0 flex-1 items-center gap-2.5 px-3 text-left sm:min-h-9 sm:px-4">
            <ChevronRight
              aria-hidden="true"
              class="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-panel-open:rotate-90"
            />
            <span class="flex min-w-0 flex-1 items-baseline gap-2">
              <span class="truncate font-medium text-foreground">{props.entry.name}</span>
              <Show when={props.entry.version}>
                {(version) => (
                  <code class="shrink-0 text-xs text-muted-foreground">{version()}</code>
                )}
              </Show>
            </span>
            <span class="max-w-[42%] shrink-0 truncate text-xs text-muted-foreground">
              {props.entry.license} · {formatLicenseBundles(props.entry.bundles)}
            </span>
          </CollapsibleTrigger>
          <Show when={props.entry.sourceUrl}>
            {(url) => (
              <a
                class={`${buttonVariants({ variant: "ghost-muted", size: "icon-micro" })} me-3 shrink-0 sm:me-4`}
                href={url()}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={`View project source for ${props.entry.name}`}
                data-tip="Project source"
              >
                <ExternalLink aria-hidden="true" class="size-3" />
              </a>
            )}
          </Show>
        </div>
        <CollapsiblePanel>
          <div class="px-9 pt-1 pb-4 sm:px-10">
            <pre class="m-0 max-w-[76ch] font-mono text-xs/5 break-words whitespace-pre-wrap text-foreground/80">
              {props.entry.noticeText}
            </pre>
          </div>
        </CollapsiblePanel>
      </article>
    </Collapsible>
  );
}

function HeaderAction(props: {
  query: string;
  onQueryChange: (query: string) => void;
  found: number;
  total: number;
}) {
  const [searching, setSearching] = createSignal(false);
  let input: HTMLInputElement | undefined;
  const count = () => (
    <p class="m-0 text-xs font-normal whitespace-nowrap text-muted-foreground tabular-nums">
      {props.found === props.total
        ? `${props.total} ${props.total === 1 ? "notice" : "notices"}`
        : `${props.found} of ${props.total}`}
    </p>
  );
  return (
    <Show
      when={searching()}
      fallback={
        <div class="flex items-center gap-1.5">
          {count()}
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label="Search open-source licenses"
            data-tip="Search licenses"
            onClick={() => {
              setSearching(true);
              flush();
              input?.focus();
            }}
          >
            <Search aria-hidden="true" class="size-3" />
          </Button>
        </div>
      }
    >
      <div class="flex items-center gap-2">
        <div class="hidden sm:block">{count()}</div>
        <InputGroup class="w-36 sm:w-44">
          <InputGroupAddon>
            <Search aria-hidden="true" class="size-3" />
          </InputGroupAddon>
          <InputGroupInput
            ref={(element: HTMLInputElement) => (input = element)}
            size="sm"
            type="search"
            placeholder="Search licenses"
            aria-label="Search open-source licenses"
            value={props.query}
            onInput={(event) => props.onQueryChange(event.currentTarget.value)}
            onBlur={() => {
              if (props.query === "") setSearching(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              props.onQueryChange("");
              setSearching(false);
            }}
          />
        </InputGroup>
      </div>
    </Show>
  );
}
