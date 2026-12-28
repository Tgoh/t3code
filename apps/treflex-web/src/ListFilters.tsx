// The parts the Pull requests and Issues pages' menus share. Follows PullRequestCompactFilterMenu.tsx
// and PullRequestListFilters.tsx in apps/web/src/components/pullRequest, and MenuSearchInput in
// ui/menu.tsx beside it. Each page has its own Filters menu, made of these.
import { pullRequestLabelColor } from "@t3tools/client-runtime/pull-request-list";
import { textDirection } from "@t3tools/shared/textDirection";
import { Dynamic, type JSX } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";

import { ChevronDown, ListFilter, Search } from "./icons";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import {
  MenuCheckboxItem,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Spinner } from "./ui/Spinner";

type IOptionIcon = (props: { class: string }) => JSX.Element;

export interface IFilterOption<Value extends string = string> {
  Value: Value;
  Label: string;
  Icon: IOptionIcon;
  /** Why it can't be picked. */
  Unavailable?: string | undefined;
}

/** What a row of a searched menu holds: an icon, a truncating name and maybe a count. */
export const FILTER_ROW = "flex min-w-0 items-center gap-2";
export const FILTER_COUNT = "shrink-0 text-xs text-muted-foreground tabular-nums";

const currentOption = <Value extends string>(
  options: ReadonlyArray<IFilterOption<Value>>,
  value: Value,
): IFilterOption<Value> => options.find((option) => option.Value === value) ?? options[0]!;

/** One choice from a few. An outlined one is labelled for what it does, else for the choice. */
export function OptionMenu<Value extends string>(props: {
  label: string;
  outlined?: { Icon: IOptionIcon; Text: string };
  /** Shows only the choice's icon, for an outlined one. */
  iconOnly?: boolean;
  value: Value;
  options: ReadonlyArray<IFilterOption<Value>>;
  onChange: (value: Value) => void;
  /** Layout only. */
  class?: string;
}) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const current = () => currentOption(props.options, props.value);
  const named = () => `${props.label}: ${current().Label}`;
  return (
    <>
      <Button
        variant={props.outlined ? "outline" : "ghost-muted"}
        size={props.outlined ? (props.iconOnly ? "icon" : "default") : "sm"}
        class={`min-w-0 ${props.class ?? ""}`}
        aria-label={props.outlined ? named() : props.label}
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        data-tip={props.iconOnly ? named() : undefined}
        onClick={(event) => setAnchor(event.currentTarget)}
        onKeyDown={(event) => {
          const { currentTarget } = event;
          openMenuFromKeys(event, () => setAnchor(currentTarget));
        }}
      >
        <Show
          when={props.outlined}
          fallback={
            <>
              <span class="truncate">{current().Label}</span>
              <ChevronDown aria-hidden="true" class="size-3 shrink-0 text-muted-foreground/70" />
            </>
          }
        >
          {(outlined) => (
            <Show
              when={props.iconOnly}
              fallback={
                <>
                  <Dynamic component={outlined().Icon} class="size-4" />
                  <span>{outlined().Text}</span>
                </>
              }
            >
              <Dynamic component={current().Icon} class="size-4" />
            </Show>
          )}
        </Show>
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup
            anchor={held()}
            align="start"
            label={props.label}
            onClose={() => setAnchor(null)}
          >
            <MenuRadioGroup
              value={props.value}
              onValueChange={(next) => props.onChange(next as Value)}
            >
              <For each={props.options} keyed={(option) => option.Value}>
                {(option) => (
                  <div data-tip={option().Unavailable} data-tip-side="right">
                    <MenuRadioItem
                      value={option().Value}
                      disabled={option().Unavailable !== undefined}
                    >
                      <span class={FILTER_ROW}>
                        <Dynamic component={option().Icon} class="size-3.5" />
                        {option().Label}
                      </span>
                    </MenuRadioItem>
                  </div>
                )}
              </For>
            </MenuRadioGroup>
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

/** The Filters button, which counts the filters in use, and its menu of `children`. */
export function FiltersMenu(props: { count: number; onOpen?: () => void; children: JSX.Element }) {
  const [anchor, setAnchor] = createSignal<HTMLElement | null>(null);
  const open = (element: HTMLElement) => {
    setAnchor(element);
    props.onOpen?.();
  };
  return (
    <>
      <Button
        variant="outline"
        aria-haspopup="menu"
        aria-expanded={anchor() === null ? "false" : "true"}
        onClick={(event) => open(event.currentTarget)}
        onKeyDown={(event) => {
          const { currentTarget } = event;
          openMenuFromKeys(event, () => open(currentTarget));
        }}
      >
        <ListFilter class="size-4" />
        <span>Filters</span>
        <Show when={props.count > 0}>
          <span class="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
            {props.count}
          </span>
        </Show>
      </Button>
      <Presence when={anchor()}>
        {(held) => (
          <MenuPopup anchor={held()} align="end" label="Filters" onClose={() => setAnchor(null)}>
            {props.children}
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

const SubTrigger = (props: { icon: IOptionIcon; label: string; hint: string }) => (
  <MenuSubTrigger>
    <Dynamic component={props.icon} class="size-3.5" />
    <span class="flex-1">{props.label}</span>
    <span class="min-w-0 max-w-32 truncate text-xs text-muted-foreground">{props.hint}</span>
  </MenuSubTrigger>
);

/** A submenu with one choice from a few. */
export function OptionSub<Value extends string>(props: {
  label: string;
  value: Value;
  options: ReadonlyArray<IFilterOption<Value>>;
  onChange: (value: Value) => void;
}) {
  const current = () => currentOption(props.options, props.value);
  return (
    <MenuSub>
      <SubTrigger icon={current().Icon} label={props.label} hint={current().Label} />
      <MenuSubPopup>
        <MenuRadioGroup value={props.value} onValueChange={(next) => props.onChange(next as Value)}>
          <MenuGroupLabel>{props.label}</MenuGroupLabel>
          <For each={props.options} keyed={(option) => option.Value}>
            {(option) => (
              <div data-tip={option().Unavailable}>
                <MenuRadioItem value={option().Value} disabled={option().Unavailable !== undefined}>
                  <span class={FILTER_ROW}>
                    <Dynamic component={option().Icon} class="size-3.5" />
                    <span class="min-w-0 flex-1 truncate">{option().Label}</span>
                    <Show when={option().Unavailable !== undefined}>
                      <span class="shrink-0">· Unavailable</span>
                    </Show>
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
              </div>
            )}
          </For>
        </MenuRadioGroup>
      </MenuSubPopup>
    </MenuSub>
  );
}

/** A submenu whose items the caller narrows to what's typed in its search. */
export function SearchSub(props: {
  icon: IOptionIcon;
  label: string;
  /** What's chosen now. */
  hint: string;
  /** Null leaves the search out, for a list too short to need one. */
  search: {
    Label: string;
    Query: string;
    Busy: boolean;
    onQuery: (query: string) => void;
  } | null;
  /** Where to start a read, and to clear the search left from last time. */
  onOpen?: () => void;
  children: JSX.Element;
}) {
  return (
    <MenuSub onOpen={() => props.onOpen?.()}>
      <SubTrigger icon={props.icon} label={props.label} hint={props.hint} />
      <MenuSubPopup>
        <Show when={props.search}>
          {(search) => (
            <label class="block min-w-0 shrink-0 cursor-text px-2 pt-1.5 pb-1">
              <div class="relative -translate-y-px border-b border-border/70 pb-1.5 transition-colors focus-within:border-ring">
                <Show
                  when={search().Busy}
                  fallback={
                    <Search
                      aria-hidden="true"
                      class="pointer-events-none absolute top-1.5 left-0 size-4 shrink-0 text-muted-foreground/55"
                    />
                  }
                >
                  <Spinner
                    aria-hidden="true"
                    size="md"
                    tone="muted"
                    class="pointer-events-none absolute top-1.5 left-0"
                  />
                </Show>
                <Input
                  unstyled
                  size="sm"
                  autofocus
                  class="rounded-none bg-transparent text-sm [&_input]:h-6.5 [&_input]:pl-5 [&_input]:font-sans [&_input]:leading-6.5"
                  placeholder={search().Label}
                  aria-label={search().Label}
                  value={search().Query}
                  onInput={(event) => search().onQuery(event.currentTarget.value)}
                />
              </div>
            </label>
          )}
        </Show>
        {props.children}
      </MenuSubPopup>
    </MenuSub>
  );
}

/** A label to tick, with its color as a dot. */
export const LabelItem = (props: {
  name: string;
  color: string | null | undefined;
  count?: number;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) => (
  <MenuCheckboxItem checked={props.checked} onCheckedChange={props.onCheckedChange}>
    <span class={FILTER_ROW}>
      <span
        aria-hidden="true"
        class="size-2.5 shrink-0 rounded-full bg-muted-foreground"
        style={{ "background-color": pullRequestLabelColor(props.color ?? null) || undefined }}
      />
      <span class="min-w-0 flex-1 truncate" dir={textDirection(props.name)}>
        {props.name}
      </span>
      <Show when={(props.count ?? 0) > 0}>
        <span class={FILTER_COUNT}>{props.count}</span>
      </Show>
    </span>
  </MenuCheckboxItem>
);
