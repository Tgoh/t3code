import { textDirection } from "@t3tools/shared/textDirection";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { matchesBaseRef } from "./baseRefs";
import { BaseRefList, CommitList, loadBaseRefs, loadCommits, NOTHING_LISTED } from "./diffTargets";
import { Check, ChevronDown } from "./icons";
import type { IBaseRef } from "./Infrastructure/sourceControlEffects";
import { relativeTimeAgo } from "./timestamps";
import { Button } from "./ui/Button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxStatus,
  openComboboxFromKeys,
} from "./ui/Combobox";
import {
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { Switch } from "./ui/Switch";

interface ICheckout {
  EnvironmentId: string;
  Cwd: string;
}

export const shortSha = (sha: string): string => sha.slice(0, 7);

export const openCommitPage = (url: string): void =>
  void window.open(url, "_blank", "noopener,noreferrer");

interface ICommitsMenuProps {
  checkout: ICheckout;
  /** The branch picked to compare with, whose commits are left out; null for the server's pick. */
  baseRef: string | null;
  /** The commit on screen. */
  selected: string | null;
  urlOf: (sha: string) => string | null;
  /** Null when the commit on screen is picked again. */
  onPick: (commit: { Sha: string; Subject: string } | null) => void;
}

function CommitsMenuBody(props: ICommitsMenuProps) {
  const list = useProvider(CommitList);
  const listState = useEntity(list);
  const dispatch = useDispatch();
  const now = Date.now();
  // eslint-disable-next-line treflex/no-action-in-lifecycle -- the list is this menu's own state, seeded by CommitsMenu
  onSettled(() => void dispatch(loadCommits, list, props.checkout, props.baseRef));
  const commits = () => listState().Found?.Commits ?? [];
  const note = () => {
    const { Found: found, Error: error } = listState();
    if (error !== null) return error;
    if (found === null) return "Loading commits...";
    if (found.Commits.length === 0) return "No commits on this branch.";
    if (!found.Truncated) return null;
    return `Showing latest ${found.Commits.length} ${found.Commits.length === 1 ? "commit" : "commits"}`;
  };
  return (
    <MenuSub>
      <MenuSubTrigger>Commits</MenuSubTrigger>
      <MenuSubPopup class="max-h-80 w-96 max-w-[calc(100vw-1rem)]">
        <MenuRadioGroup value={props.selected ?? ""} onValueChange={() => undefined}>
          <For each={commits()}>
            {(commit) => (
              <div
                class={`flex items-center rounded-sm ${props.selected === commit.Sha ? "bg-foreground/[0.08]" : ""}`}
              >
                <div class="min-w-0 flex-1">
                  <MenuRadioItem
                    value={commit.Sha}
                    closeOnClick
                    data-tip={commit.Subject}
                    data-tip-side="right"
                    onClick={() => props.onPick(props.selected === commit.Sha ? null : commit)}
                  >
                    <span class="flex items-center gap-3">
                      <span class="min-w-0 flex-1 truncate" dir={textDirection(commit.Subject)}>
                        {commit.Subject}
                      </span>
                      <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {relativeTimeAgo(commit.CommittedAt, now)}
                      </span>
                    </span>
                  </MenuRadioItem>
                </div>
                <Show
                  when={props.urlOf(commit.Sha)}
                  fallback={
                    <span class="shrink-0 px-2 font-mono text-xs text-muted-foreground">
                      {shortSha(commit.Sha)}
                    </span>
                  }
                >
                  {(url) => (
                    <div class="shrink-0">
                      <MenuItem
                        aria-label={`Open commit ${shortSha(commit.Sha)}`}
                        onClick={() => openCommitPage(url())}
                      >
                        <span class="font-mono text-xs text-muted-foreground underline underline-offset-4">
                          {shortSha(commit.Sha)}
                        </span>
                      </MenuItem>
                    </div>
                  )}
                </Show>
              </div>
            )}
          </For>
        </MenuRadioGroup>
        <Show when={note()}>{(text) => <MenuItem disabled>{text()}</MenuItem>}</Show>
      </MenuSubPopup>
    </MenuSub>
  );
}

/** The scope menu's Commits submenu, read when that menu opens so the list is there to hover. */
export function CommitsMenu(props: ICommitsMenuProps) {
  const value = useProvider(CommitList, () => NOTHING_LISTED);
  return (
    <CommitList value={value}>
      <CommitsMenuBody {...props} />
    </CommitList>
  );
}

const AUTOMATIC = "__automatic_base__";
const REF_COLUMNS = "grid w-full min-w-0 grid-cols-[minmax(0,1fr)_2rem] items-center";

interface IBaseRefPickerProps {
  checkout: ICheckout;
  /** The branch the diff was compared with, as its toolbar shows it. */
  label: string;
  /** The branch on the other side, which can't be compared with itself. */
  head: string;
  /** The branch picked, or null for the server's pick. */
  selected: string | null;
  onPick: (ref: string | null) => void;
}

function BaseRefPopup(props: IBaseRefPickerProps & { trigger: HTMLElement; onClose: () => void }) {
  const list = useProvider(BaseRefList);
  const listState = useEntity(list);
  const dispatch = useDispatch();
  const loading = useInFlight(loadBaseRefs, () => listState());
  const [query, setQuery] = createSignal("");
  const load = (asked: string) =>
    void dispatch(loadBaseRefs, list, props.checkout, props.head, asked);
  onSettled(() => load(""));
  const refs = createMemo(() =>
    (listState().Found ?? []).filter((ref) => matchesBaseRef(ref, query())),
  );
  const valueOf = (ref: IBaseRef) =>
    props.selected !== null && props.selected === ref.Remote
      ? props.selected
      : (ref.Local ?? ref.Remote ?? ref.Label);
  const choose = (ref: string | null) => {
    props.onPick(ref);
    props.onClose();
  };
  return (
    <Combobox value={props.selected ?? AUTOMATIC}>
      <ComboboxPopup
        anchor={props.trigger}
        align="start"
        class="w-72 max-w-[calc(100vw-1rem)] min-w-0 overflow-hidden"
        keepsKeyboardDown
        onClose={props.onClose}
      >
        <ComboboxSearchInput
          dir="ltr"
          placeholder="Search refs..."
          pending={loading()}
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            load(event.currentTarget.value);
          }}
        />
        <div
          class={`${REF_COLUMNS} shrink-0 border-b border-border/70 ps-3 pe-6.5 pt-2 pb-1.5 text-3xs font-medium tracking-wide text-muted-foreground uppercase`}
        >
          <span>Branch</span>
          <span class="text-right">Remote</span>
        </div>
        <ComboboxEmpty>
          <Show when={refs().length === 0 && query().trim() !== "" && listState().Error === null}>
            {loading() ? "Loading refs..." : "No matching refs."}
          </Show>
        </ComboboxEmpty>
        <div class="flex max-h-64 min-h-0 flex-col overflow-hidden">
          <ComboboxList>
            <Show when={query().trim() === ""}>
              <ComboboxItem value={AUTOMATIC} onClick={() => choose(null)}>
                <span class="block min-w-0 truncate">Automatic</span>
              </ComboboxItem>
            </Show>
            <For each={refs()}>
              {(ref) => (
                <ComboboxItem value={valueOf(ref)} onClick={() => choose(valueOf(ref))}>
                  <div class={`${REF_COLUMNS} overflow-hidden`}>
                    <span dir="ltr" class="block min-w-0 truncate pe-2">
                      {ref.Label}
                    </span>
                    <Show
                      when={ref.Local !== null && ref.Remote !== null}
                      fallback={
                        <Show when={ref.Remote}>
                          <span
                            class="flex justify-end text-muted-foreground"
                            data-tip="Remote only"
                          >
                            <Check role="img" aria-label="Remote only" class="size-3" />
                          </span>
                        </Show>
                      }
                    >
                      <div
                        class="flex justify-end"
                        onClick={(event) => event.stopPropagation()}
                        onPointerDown={(event) => event.stopPropagation()}
                        onMouseUp={(event) => event.stopPropagation()}
                      >
                        <Switch
                          aria-label={`Use remote version of ${ref.Label}`}
                          checked={props.selected === ref.Remote}
                          class="[--thumb-size:--spacing(3)]"
                          onCheckedChange={(checked) =>
                            props.onPick(checked ? ref.Remote : ref.Local)
                          }
                        />
                      </div>
                    </Show>
                  </div>
                </ComboboxItem>
              )}
            </For>
          </ComboboxList>
        </div>
        <Show when={listState().Error}>
          {(error) => <ComboboxStatus>{error()}</ComboboxStatus>}
        </Show>
      </ComboboxPopup>
    </Combobox>
  );
}

/** Follows the comparison target in apps/web/src/components/DiffPanel.tsx (`canSelectBranchBase`). */
export function BaseRefPicker(props: IBaseRefPickerProps) {
  const [open, setOpen] = createSignal(false);
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  return (
    <>
      <Button
        ref={setTrigger}
        size="xs"
        variant="ghost-muted"
        class="max-w-48 min-w-9 @max-[20rem]/diff-refs:shrink"
        aria-label={`Change comparison target. Currently ${props.label}`}
        aria-haspopup="listbox"
        aria-expanded={open() ? "true" : "false"}
        onClick={() => setOpen(!open())}
        onKeyDown={(event) => openComboboxFromKeys(event, () => setOpen(true))}
      >
        <span dir="ltr" class="min-w-0 truncate">
          {props.label}
        </span>
        <ChevronDown class="size-3.5 shrink-0 opacity-70" />
      </Button>
      <Presence when={open() && trigger()}>
        {(anchor) => (
          <BaseRefSession {...props} trigger={anchor()} onClose={() => setOpen(false)} />
        )}
      </Presence>
    </>
  );
}

function BaseRefSession(
  props: IBaseRefPickerProps & { trigger: HTMLElement; onClose: () => void },
) {
  const value = useProvider(BaseRefList, () => NOTHING_LISTED);
  return (
    <BaseRefList value={value}>
      <BaseRefPopup {...props} />
    </BaseRefList>
  );
}
