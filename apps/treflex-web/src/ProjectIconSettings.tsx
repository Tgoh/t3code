// Follows the project icon row of ProjectSettingsPanel.tsx, ProjectIconPickerDialog.tsx and
// ProjectFaviconPickerDialog.tsx in apps/web/src/components/settings.
import type { ProjectIconColor, ProjectIconOverride } from "@t3tools/contracts";
import { createMemo, createSignal, For, Match, Show, Switch, untrack } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { ICON_COLORS, ProjectBadge } from "./brand";
import Environment, { projectCommand } from "./Environment";
import { FileSearch } from "./FilePicker";
import { Icon } from "./Icon";
import { Search } from "./icons";
import type { IWireProject } from "./Infrastructure/wire";
import { lucideIcon, searchLucideIcons } from "./lucideIcons";
import { isScratch } from "./moveThread";
import { projectMonogram } from "./projectIcon";
import {
  CATEGORY_ICONS,
  defaultProjectIcon,
  EMOJI_CATEGORIES,
  firstEmoji,
  hasDefaultIcon,
  ICON_CATEGORIES,
  iconDescription,
  iconDraft,
  iconFromDraft,
  type IIconDraft,
  isListedEmoji,
  monogramText,
} from "./projectIconOptions";
import { ResetButton, SettingsRowFrame } from "./SettingsView";
import { Button } from "./ui/Button";
import { CommandDialog, CommandDialogPopup } from "./ui/Command";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Input } from "./ui/Input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { Presence } from "./ui/Presence";
import { ScrollArea } from "./ui/ScrollArea";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";
import { lastPressWasTouch } from "./ui/touch";

const OPTION =
  "flex size-9 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid forced-colors:aria-pressed:-outline-offset-2 forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-dashed forced-colors:focus-visible:-outline-offset-2 forced-colors:aria-pressed:focus-visible:outline-4 forced-colors:aria-pressed:focus-visible:outline-double forced-colors:aria-pressed:focus-visible:-outline-offset-4";
const SELECTED = "bg-accent ring-1 ring-inset ring-border";
const GRID = "grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-0.5";
const LABEL = "mb-1.5 text-xs font-medium text-muted-foreground";

const SWATCHES: Record<ProjectIconColor, string> = {
  gray: "bg-gray-500",
  red: "bg-red-500",
  orange: "bg-orange-500",
  amber: "bg-amber-500",
  yellow: "bg-yellow-500",
  lime: "bg-lime-500",
  green: "bg-green-500",
  emerald: "bg-emerald-500",
  teal: "bg-teal-500",
  cyan: "bg-cyan-500",
  sky: "bg-sky-500",
  blue: "bg-blue-500",
  indigo: "bg-indigo-500",
  violet: "bg-violet-500",
  purple: "bg-purple-500",
  fuchsia: "bg-fuchsia-500",
  pink: "bg-pink-500",
  rose: "bg-rose-500",
};

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const iconLabel = (name: string) => name.split("-").map(capital).join(" ");
const composing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

export function ProjectIconRow(props: { project: IWireProject }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const saving = useInFlight(projectCommand, () => environmentState());
  const [picker, setPicker] = createSignal<"icon" | "file" | null>(null);
  const scratch = () => isScratch(environmentState().Replica.Config ?? null, props.project);
  const save = (faviconPath: string | null, projectIcon: ProjectIconOverride | null) =>
    void dispatch(projectCommand, environment, props.project.id, {
      Kind: "icon",
      FaviconPath: faviconPath,
      ProjectIcon: projectIcon,
    });
  return (
    <>
      <SettingsRowFrame
        title={
          <>
            Project icon
            <Show when={!hasDefaultIcon(props.project, scratch())}>
              <ResetButton
                label="project icon"
                onClick={() => save(null, defaultProjectIcon(scratch()))}
              />
            </Show>
          </>
        }
        description={iconDescription(props.project)}
        control={
          <div class="flex items-center gap-2">
            <ProjectBadge project={props.project} size={24} />
            <Button
              size="sm"
              variant="outline"
              aria-label="Choose a project icon"
              disabled={saving()}
              onClick={() => setPicker("icon")}
            >
              Choose icon
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label="Choose a project icon file"
              disabled={saving()}
              onClick={() => setPicker("file")}
            >
              Choose file
            </Button>
          </div>
        }
      />
      <Presence when={picker() === "icon"}>
        {() => (
          <IconDialog
            project={props.project}
            onClose={() => setPicker(null)}
            onSelect={(icon) => save(null, icon)}
          />
        )}
      </Presence>
      <Presence when={picker() === "file"}>
        {() => (
          <CommandDialog onClose={() => setPicker(null)}>
            <CommandDialogPopup aria-label="Choose project icon" class="overflow-hidden">
              <FileSearch
                images
                cwd={props.project.workspaceRoot}
                heading={props.project.title}
                onChoose={(path) => {
                  setPicker(null);
                  save(path, null);
                }}
              />
            </CommandDialogPopup>
          </CommandDialog>
        )}
      </Presence>
    </>
  );
}

function IconDialog(props: {
  project: IWireProject;
  onClose: () => void;
  onSelect: (icon: ProjectIconOverride) => void;
}) {
  const title = untrack(() => props.project.title);
  const current = untrack(() => props.project.projectIcon ?? null);
  const [draft, setDraft] = createSignal(iconDraft(current, title));
  const change = (next: Partial<IIconDraft>) => setDraft((held) => ({ ...held, ...next }));
  const icon = createMemo(() => iconFromDraft(draft()));
  const shown = (): ProjectIconOverride =>
    icon() ?? { kind: "monogram", text: projectMonogram(title), color: draft().Color };
  const save = () => {
    const chosen = icon();
    if (chosen === null) return;
    props.onSelect(chosen);
    props.onClose();
  };
  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.repeat || composing(event)) return;
    event.preventDefault();
    save();
  };
  return (
    <Dialog onClose={() => props.onClose()}>
      <DialogPopup
        class="w-full sm:w-[32rem]"
        // The toggles have no tab stop yet when the dialog looks for its first one.
        initialFocus={(popup) =>
          lastPressWasTouch() ? null : popup.querySelector<HTMLElement>("[data-slot=toggle]")
        }
      >
        <DialogHeader>
          <DialogTitle>Choose project icon</DialogTitle>
          <DialogDescription>Choose an icon, emoji, or monogram.</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div class="space-y-4">
            <div class="flex items-center gap-3 rounded-xl border bg-muted/40 p-3">
              <span class="flex size-11 shrink-0 items-center justify-center rounded-lg border bg-background">
                <ProjectBadge
                  project={{ ...props.project, projectIcon: shown() }}
                  size={shown().kind === "monogram" ? 32 : 24}
                />
              </span>
              <div class="min-w-0">
                <div class="truncate text-sm font-medium" dir="auto">
                  {title}
                </div>
                <div class="truncate text-xs text-muted-foreground">
                  {draft().Mode === "lucide" ? iconLabel(draft().IconName) : capital(shown().kind)}
                </div>
              </div>
            </div>
            <IconPicker
              draft={draft()}
              saved={current?.kind === "lucide" ? current.name : null}
              onChange={change}
              onKeyDown={onEnter}
            />
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Button disabled={icon() === null} onClick={save}>
            Save icon
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The icon's kind, its colour, and the choices of that kind. */
export function IconPicker(props: {
  draft: IIconDraft;
  /** The Lucide icon it had, which stays on offer. */
  saved: string | null;
  onChange: (change: Partial<IIconDraft>) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}) {
  return (
    <>
      <ToggleGroup
        aria-label="Icon type"
        variant="segmented"
        class="w-full *:flex-1"
        value={[props.draft.Mode]}
        onValueChange={([mode]) => {
          if (mode === "lucide" || mode === "emoji" || mode === "monogram")
            props.onChange({ Mode: mode });
        }}
      >
        <Toggle value="lucide">Icons</Toggle>
        <Toggle value="emoji">Emoji</Toggle>
        <Toggle value="monogram">Monogram</Toggle>
      </ToggleGroup>
      <Show when={props.draft.Mode !== "emoji"}>
        <div>
          <div class={LABEL}>Color</div>
          <div class="flex flex-wrap" role="group" aria-label="Icon color">
            <For each={Object.keys(SWATCHES) as ProjectIconColor[]}>
              {(color) => (
                <button
                  type="button"
                  aria-label={capital(color)}
                  aria-pressed={props.draft.Color === color ? "true" : "false"}
                  class="flex size-6 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => props.onChange({ Color: color })}
                >
                  <span
                    class={`size-3.5 rounded-full ${SWATCHES[color]} ${
                      props.draft.Color === color
                        ? "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover"
                        : ""
                    }`}
                  />
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
      <Switch>
        <Match when={props.draft.Mode === "lucide"}>
          <IconPane
            draft={props.draft}
            saved={props.saved}
            onPick={(name) => props.onChange({ IconName: name })}
          />
        </Match>
        <Match when={props.draft.Mode === "emoji"}>
          <EmojiPane
            emoji={props.draft.Emoji}
            onEmoji={(emoji) => props.onChange({ Emoji: emoji })}
            onKeyDown={(event) => props.onKeyDown?.(event)}
          />
        </Match>
        <Match when={props.draft.Mode === "monogram"}>
          <Letters
            letters={props.draft.Letters}
            onLetters={(letters) => props.onChange({ Letters: letters })}
            onKeyDown={(event) => props.onKeyDown?.(event)}
          />
        </Match>
      </Switch>
    </>
  );
}

function IconPane(props: {
  draft: IIconDraft;
  saved: string | null;
  onPick: (name: string) => void;
}) {
  const [query, setQuery] = createSignal("");
  const found = createMemo(() => searchLucideIcons(query()));
  const unlisted = createMemo(() =>
    [...new Set([props.draft.IconName, props.saved])].filter(
      (name): name is string => name !== null && !CATEGORY_ICONS.includes(name),
    ),
  );
  const grid = (names: readonly string[]) => (
    <div class={GRID}>
      <For each={names}>
        {(name) => {
          const selected = () => props.draft.IconName === name;
          return (
            <button
              type="button"
              aria-label={iconLabel(name)}
              aria-pressed={selected() ? "true" : "false"}
              class={`${OPTION} ${selected() ? SELECTED : ""}`}
              style={selected() ? { color: ICON_COLORS[props.draft.Color] } : {}}
              onClick={() => props.onPick(name)}
            >
              <Show when={lucideIcon(name)}>
                {(node) => <Icon name={name} node={node()} class="size-4.5" />}
              </Show>
            </button>
          );
        }}
      </For>
    </div>
  );
  return (
    <div class="space-y-3">
      <InputGroup>
        <InputGroupAddon>
          <Search aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          type="text"
          role="searchbox"
          value={query()}
          aria-label="Search Lucide icons"
          placeholder="Search all Lucide icons"
          autocomplete="off"
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || composing(event)) return;
            if (query() === "" && !event.repeat) return;
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }}
        />
      </InputGroup>
      <div class="h-64">
        <ScrollArea scrollFade>
          <div class="space-y-3 p-0.5">
            <Show
              when={found()}
              fallback={
                <>
                  <Show when={unlisted().length > 0}>
                    <section>
                      <div class={LABEL}>Current</div>
                      {grid(unlisted())}
                    </section>
                  </Show>
                  <For each={ICON_CATEGORIES}>
                    {(category) => (
                      <section aria-label={category.Label}>
                        <div class={LABEL}>{category.Label}</div>
                        {grid(category.Icons)}
                      </section>
                    )}
                  </For>
                </>
              }
            >
              {(names) => (
                <Show
                  when={names().length > 0}
                  fallback={
                    <p class="m-0 py-10 text-center text-sm text-muted-foreground">
                      No icons found.
                    </p>
                  }
                >
                  {grid(names())}
                </Show>
              )}
            </Show>
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}

function EmojiPane(props: {
  emoji: string;
  onEmoji: (emoji: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  const start = untrack(() => props.emoji);
  const [custom, setCustom] = createSignal(isListedEmoji(start) ? "" : start);
  // Emptying the box goes back to the last emoji picked from the grid.
  const [picked, setPicked] = createSignal(isListedEmoji(start) ? start : "");
  return (
    <div class="space-y-3">
      <div class="h-56">
        <ScrollArea scrollFade>
          <div class="space-y-3 p-0.5">
            <For each={EMOJI_CATEGORIES}>
              {(category) => (
                <section aria-label={category.Label}>
                  <div class={LABEL}>{category.Label}</div>
                  <div class={GRID}>
                    <For each={category.Emojis}>
                      {([emoji, label]) => (
                        <button
                          type="button"
                          aria-label={label}
                          aria-pressed={props.emoji === emoji ? "true" : "false"}
                          class={`${OPTION} text-xl ${props.emoji === emoji ? SELECTED : ""}`}
                          onClick={() => {
                            setCustom("");
                            setPicked(emoji);
                            props.onEmoji(emoji);
                          }}
                        >
                          {emoji}
                        </button>
                      )}
                    </For>
                  </div>
                </section>
              )}
            </For>
          </div>
        </ScrollArea>
      </div>
      <div>
        <div class={LABEL}>Or paste any emoji</div>
        <Input
          value={custom()}
          aria-label="Custom emoji"
          placeholder="Paste an emoji"
          aria-invalid={custom().trim() !== "" && firstEmoji(custom()) === null ? "true" : "false"}
          autocomplete="off"
          onInput={(event) => {
            const value = event.currentTarget.value;
            setCustom(value);
            props.onEmoji(value.trim() === "" ? picked() : (firstEmoji(value) ?? value));
          }}
          onKeyDown={(event) => props.onKeyDown(event)}
        />
      </div>
    </div>
  );
}

function Letters(props: {
  letters: string;
  onLetters: (letters: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  const valid = () => monogramText(props.letters) !== null;
  return (
    <div class="space-y-1.5">
      <label for="project-monogram" class="block text-xs font-medium text-muted-foreground">
        Letters
      </label>
      <Input
        id="project-monogram"
        value={props.letters}
        class="w-28"
        aria-describedby="project-monogram-hint"
        aria-invalid={valid() ? "false" : "true"}
        autocomplete="off"
        onInput={(event) => props.onLetters(event.currentTarget.value)}
        onKeyDown={(event) => props.onKeyDown(event)}
      />
      <p
        id="project-monogram-hint"
        class={`m-0 text-xs ${valid() ? "text-muted-foreground" : "text-destructive-foreground"}`}
      >
        One or two letters or numbers.
      </p>
    </div>
  );
}
