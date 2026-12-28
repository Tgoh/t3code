import type { ThemedToken } from "@pierre/diffs";
import type { JSX } from "@solidjs/web";
import {
  contentSearchFileCount,
  groupContentMatches,
  splitMatchedLine,
} from "@t3tools/client-runtime/project-content-search";
import {
  AuthFilesystemReadScope,
  PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH,
  sessionGrantsScope,
} from "@t3tools/contracts";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  Match,
  Show,
  Switch,
} from "solid-js";
import { createProvider, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { lineTokens } from "./codeHighlight";
import { CommandPaletteContent } from "./CommandPaletteContent";
import {
  answers,
  emptyContentSearch,
  type IContentQuery,
  type IContentSearch,
  isSearchable,
  queryTooLong,
  sameOptions,
  searchProjectContents,
} from "./contentSearch";
import Environment from "./Environment";
import { backKeys, NoProject } from "./FilePicker";
import type { IContentMatch } from "./Infrastructure/commandEffects";
import { arrowStep, stepHighlight } from "./listNavigation";
import { FileIcon } from "./Markdown";
import type { ICodeTheme } from "./codeThemes";
import { codeTheme } from "./Preferences";
import { openFile, projectName, searchRoot } from "./ThreadSession";
import type { IThreadSession } from "./ThreadSession";
import { cleanupRef } from "./ui/cleanupRef";
import { ScrollArea } from "./ui/ScrollArea";
import { Spinner } from "./ui/Spinner";
import { Toggle } from "./ui/Toggle";

/** Highlighting all 500 rows at once stalls the page. */
const VISIBLE_MATCH_WINDOW = 100;

const STATUS = "flex h-9 shrink-0 items-center border-b px-3 text-xs text-muted-foreground";
const ROW =
  "flex h-7 w-full min-w-0 scroll-mt-2 items-center gap-3 px-3 text-left font-mono text-xs hover:bg-accent/60 disabled:pointer-events-none";
const ACTIVE_ROW =
  "bg-accent text-accent-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2";

const ProjectContentSearch = createProvider<IContentSearch>("ProjectContentSearch", {
  component: true,
});

const counted = (count: number, noun: string, more = "") =>
  `${count.toLocaleString()}${more} ${noun}${count === 1 && more === "" ? "" : "s"}`;

// Follows apps/web/src/components/search/ProjectContentSearchDialog.tsx.
/** The palette's search inside a project's files, for the thread on screen. */
export function ProjectSearch(props: {
  session: IThreadSession | null;
  onBack: () => void;
  onClose: () => void;
}) {
  const root = useSelect(searchRoot, () => props.session);
  return (
    <Show
      when={root()}
      keyed
      fallback={<NoProject placeholder="Search project contents…" fill onBack={props.onBack} />}
    >
      {(cwd) => <ProjectContents {...props} cwd={cwd} />}
    </Show>
  );
}

function ProjectContents(props: {
  session: IThreadSession | null;
  cwd: string;
  onBack: () => void;
  onClose: () => void;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const scheme = useSelect(codeTheme, environment);
  const title = useSelect(projectName, () => props.session);
  const found = useProvider(ProjectContentSearch, emptyContentSearch);
  const foundState = useEntity(found);
  const dispatch = useDispatch();
  const listId = createUniqueId();
  let list: HTMLDivElement | undefined;
  const [query, setQuery] = createSignal<IContentQuery>({
    Text: "",
    CaseSensitive: false,
    WholeWord: false,
    UseRegex: false,
  });

  const canRead = () => sessionGrantsScope(environmentState().Session, AuthFilesystemReadScope);
  const change = (patch: Partial<IContentQuery>) => {
    const next = { ...query(), ...patch };
    setQuery(next);
    void dispatch(searchProjectContents, found, environmentState().EnvironmentId, props.cwd, next);
  };

  const searchable = () => canRead() && isSearchable(query().Text);
  const pending = () => searchable() && !answers(foundState().Answered, query());
  const error = () => {
    if (!canRead()) return "This connection cannot search host files.";
    if (queryTooLong(query().Text))
      return `Search is limited to ${PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH} characters.`;
    return foundState().Error;
  };
  // A longer query keeps the last matches on screen until it's answered; a changed option doesn't.
  const matches = createMemo<readonly IContentMatch[]>(() =>
    searchable() && sameOptions(foundState().Answered, query()) ? foundState().Matches : [],
  );
  const [selected, setSelected] = createSignal<number>(() => {
    matches();
    return 0;
  });
  const [visibleCount, setVisibleCount] = createSignal<number>(() => {
    matches();
    return VISIBLE_MATCH_WINDOW;
  });
  createEffect(matches, () => {
    list?.querySelector(`[data-row="0"]`)?.scrollIntoView({ block: "nearest" });
  });
  const visible = createMemo(() => matches().slice(0, visibleCount()));
  const groups = createMemo(() => groupContentMatches(visible()));
  const matchCounts = createMemo(() => {
    const counts = new Map<string, number>();
    for (const { path } of matches()) counts.set(path, (counts.get(path) ?? 0) + 1);
    return counts;
  });
  const lineNumberWidth = () =>
    `max(2.5rem, ${Math.max(0, ...visible().map((match) => String(match.lineNumber).length))}ch)`;

  const choose = (match: IContentMatch | undefined) => {
    const session = props.session;
    if (match === undefined || pending() || error() !== null || session === null) return;
    props.onClose();
    void dispatch(openFile, session.$Id, match.path, match.lineNumber);
  };
  const takeBack = backKeys(() => props.onBack());
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229 || takeBack(event)) return;
    const step = arrowStep(event.key);
    if (step !== null) {
      const next = stepHighlight(selected(), matches().length, step);
      if (next === null) return;
      event.preventDefault();
      setSelected(next);
      if (next >= visibleCount()) setVisibleCount(next + VISIBLE_MATCH_WINDOW);
      flush();
      list?.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(matches()[selected()]);
    }
  };

  const status = () => {
    const files = counted(contentSearchFileCount(matches()), "file");
    return `${counted(matches().length, "result", foundState().Truncated ? "+" : "")} in ${files}`;
  };
  const emptyMessage = () => {
    if (!canRead()) return error();
    if (query().Text.trim() === "") return "Type to search across your project.";
    return pending() || error() !== null || foundState().InvalidRegex ? null : "No results found.";
  };
  const rowId = (index: number) => `${listId}-${index}`;

  return (
    <CommandPaletteContent
      inputProps={{
        "aria-label": `Search file contents in ${title() ?? "this project"}`,
        dir: "ltr",
        disabled: !canRead(),
        placeholder: `Search in ${title() ?? "this project"}`,
        "aria-controls": matches().length > 0 ? listId : undefined,
        "aria-activedescendant": matches().length > 0 ? rowId(selected()) : undefined,
        value: query().Text,
        onInput: (event) => change({ Text: event.currentTarget.value }),
        onKeyDown,
      }}
      endInset="md"
      inputAccessory={
        <div class="absolute inset-e-2.5 top-1/2 flex shrink-0 -translate-y-1/2 items-center gap-0.5 rounded-lg border bg-muted/30 p-0.5">
          <SearchOption
            label="Match case"
            active={query().CaseSensitive}
            disabled={!canRead()}
            onClick={() => change({ CaseSensitive: !query().CaseSensitive })}
          >
            Aa
          </SearchOption>
          <SearchOption
            label="Match whole word"
            active={query().WholeWord}
            disabled={!canRead()}
            onClick={() => change({ WholeWord: !query().WholeWord })}
          >
            <span class="underline decoration-2 underline-offset-2">ab</span>
          </SearchOption>
          <SearchOption
            label="Use regular expression"
            active={query().UseRegex}
            disabled={!canRead()}
            onClick={() => change({ UseRegex: !query().UseRegex })}
          >
            .*
          </SearchOption>
        </div>
      }
      footerActionLabel="Open file"
      showBackHint={false}
      escapeLabel="Back"
      panelSize="fill"
    >
      <Show when={canRead() && query().Text.trim() !== ""}>
        <div aria-live="polite" class={STATUS}>
          <Switch fallback={status()}>
            <Match when={pending()}>
              <span class="flex items-center gap-2">
                <Spinner size="sm" /> Searching…
              </span>
            </Match>
            <Match when={error()}>{(text) => <span class="text-destructive">{text()}</span>}</Match>
            <Match when={foundState().InvalidRegex}>
              <span class="text-destructive">Invalid regular expression</span>
            </Match>
          </Switch>
        </div>
      </Show>
      <Show
        when={matches().length > 0}
        fallback={
          <div class="flex flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground">
            {emptyMessage()}
          </div>
        }
      >
        <ScrollArea class="min-h-0 flex-1" scrollFade overlayScrollbars>
          <div
            ref={(element) => {
              list = element;
            }}
            id={listId}
            role="listbox"
            aria-label="Results"
            class="py-2"
          >
            <For each={groups()} keyed={(group) => group.path}>
              {(group) => (
                <div role="group" aria-label={group().path} class="pb-2">
                  <div class="sticky top-0 z-10 flex h-8 items-center gap-2 bg-popover/95 px-3 text-xs backdrop-blur-sm">
                    <FileIcon path={group().path} class="size-3.5 shrink-0" />
                    <span class="font-medium text-foreground">{group().name}</span>
                    <Show when={group().directory}>
                      {(directory) => (
                        <span dir="ltr" class="min-w-0 truncate text-muted-foreground">
                          {directory()}
                        </span>
                      )}
                    </Show>
                    <span class="ml-auto rounded-full bg-muted px-1.5 py-0.5 tabular-nums text-3xs text-muted-foreground">
                      {matchCounts().get(group().path)}
                    </span>
                  </div>
                  <For each={group().matches} keyed={(row) => row.resultIndex}>
                    {(row) => {
                      const active = () => row().resultIndex === selected();
                      return (
                        <button
                          type="button"
                          role="option"
                          tabindex={-1}
                          id={rowId(row().resultIndex)}
                          data-row={row().resultIndex}
                          aria-selected={active() ? "true" : "false"}
                          class={active() ? `${ROW} ${ACTIVE_ROW}` : ROW}
                          disabled={pending() || error() !== null}
                          onMouseDown={(event) => event.preventDefault()}
                          onPointerMove={() => {
                            if (!active()) setSelected(row().resultIndex);
                          }}
                          onClick={() => choose(row().match)}
                        >
                          <span
                            class="shrink-0 text-right tabular-nums text-muted-foreground/70"
                            style={{ width: lineNumberWidth() }}
                          >
                            {row().match.lineNumber}
                          </span>
                          <span dir="ltr" class="min-w-0 flex-1 truncate whitespace-pre">
                            <HighlightedLine match={row().match} scheme={scheme()} />
                          </span>
                        </button>
                      );
                    }}
                  </For>
                </div>
              )}
            </For>
            <Show when={matches().length > visibleCount()}>
              <MoreRows
                onReached={() => setVisibleCount((count) => count + VISIBLE_MATCH_WINDOW)}
              />
            </Show>
          </div>
        </ScrollArea>
      </Show>
    </CommandPaletteContent>
  );
}

function SearchOption(props: {
  label: string;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <Toggle
      size="segmented"
      variant="segmented"
      aria-label={props.label}
      data-tip={props.label}
      disabled={props.disabled}
      pressed={props.active}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => props.onClick()}
    >
      <span class="font-mono">{props.children}</span>
    </Toggle>
  );
}

function MoreRows(props: { onReached: () => void }) {
  return (
    <div
      ref={cleanupRef<HTMLDivElement>((element) => {
        const observer = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) props.onReached();
        });
        observer.observe(element);
        return () => observer.disconnect();
      })}
      class="h-8"
      aria-hidden="true"
    />
  );
}

type ILineToken = Pick<ThemedToken, "content" | "offset" | "color" | "fontStyle">;

function tokenStyle({ color, fontStyle = 0 }: ILineToken): JSX.CSSProperties {
  return {
    ...(color ? { color } : {}),
    ...(fontStyle & 1 ? { "font-style": "italic" } : {}),
    ...(fontStyle & 2 ? { "font-weight": "700" } : {}),
    ...(fontStyle & 4 ? { "text-decoration": "underline" } : {}),
  };
}

// Follows apps/web/src/components/search/HighlightedSearchLine.tsx.
function HighlightedLine(props: { match: IContentMatch; scheme: ICodeTheme }) {
  const [colored, setColored] = createSignal<{
    Line: string;
    Tokens: readonly ILineToken[];
  } | null>(null);
  createEffect(
    () => ({ path: props.match.path, line: props.match.lineContent, scheme: props.scheme }),
    ({ path, line, scheme }) => {
      let live = true;
      lineTokens(path, line, scheme).then(
        (tokens) => {
          if (live && tokens !== null) setColored({ Line: line, Tokens: tokens });
        },
        () => undefined,
      );
      return () => {
        live = false;
      };
    },
  );
  const runs = () => {
    const line = props.match.lineContent;
    const held = colored();
    const tokens = held?.Line === line ? held.Tokens : [{ content: line, offset: 0 }];
    return splitMatchedLine(line, props.match.matchRanges, tokens);
  };
  return (
    <For each={runs()} keyed={false}>
      {(run) => (
        <Show
          when={run().matched}
          fallback={<span style={tokenStyle(run().token)}>{run().text}</span>}
        >
          <mark class="rounded-xs bg-primary/25 text-inherit" style={tokenStyle(run().token)}>
            {run().text}
          </mark>
        </Show>
      )}
    </For>
  );
}
