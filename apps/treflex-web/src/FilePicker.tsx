import type { SearchRange } from "@t3tools/shared/paletteSearch";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { createProvider, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import {
  CommandPaletteContent,
  ITEM_ICON_CLASS,
  PaletteEmptyState,
  PaletteResultRow,
} from "./CommandPaletteContent";
import Environment from "./Environment";
import {
  emptyFileSearch,
  type IProjectFileSearch,
  normalizeFileQuery,
  searchProjectFiles,
} from "./fileSearch";
import { Highlighted } from "./Highlighted";
import { arrowStep, stepHighlight } from "./listNavigation";
import { FileIcon, useMediaUrl } from "./Markdown";
import { paletteKey } from "./paletteKeys";
import { getProjectFilePickerMatches, groupMatchRanges } from "./stockFiles";
import { openFile, projectName, searchRoot } from "./ThreadSession";
import type { IThreadSession } from "./ThreadSession";
import { cleanupRef } from "./ui/cleanupRef";
import { CommandGroup, CommandList } from "./ui/Command";
import { Spinner } from "./ui/Spinner";

const PENDING_NOTE_DELAY_MS = 150;
const MATCH_MARK = "bg-transparent font-semibold text-foreground";
const PATH = "min-w-0 max-w-[45%] shrink-0 truncate text-muted-foreground/70 text-xs";

const ProjectFileSearch = createProvider<IProjectFileSearch>("ProjectFileSearch", {
  component: true,
});

const rangesOf = (indices: ReadonlyArray<number>): SearchRange[] =>
  groupMatchRanges(indices).map(([start, end]) => ({ start, end }));

function MatchedText(props: { text: string; indices: ReadonlyArray<number>; searched: boolean }) {
  return (
    <Show when={props.searched} fallback={props.text}>
      <span class="text-muted-foreground">
        <Highlighted text={props.text} ranges={rangesOf(props.indices)} markClass={MATCH_MARK} />
      </span>
    </Show>
  );
}

// Follows apps/web/src/components/files/ProjectFilePicker.tsx.
/** The palette's file search, for the thread on screen. `onBack` returns to the palette's commands. */
export function FilePicker(props: {
  session: IThreadSession | null;
  onBack: () => void;
  onClose: () => void;
}) {
  const root = useSelect(searchRoot, () => props.session);
  return (
    <Show
      when={root()}
      keyed
      fallback={<NoProject placeholder="Search files…" onBack={props.onBack} />}
    >
      {(cwd) => <ProjectFiles {...props} cwd={cwd} />}
    </Show>
  );
}

export function backKeys(onBack: () => void) {
  return (event: KeyboardEvent): boolean => {
    const action = paletteKey(event, { InSubmenu: true, Query: "never empty" });
    if (action === null) return false;
    event.preventDefault();
    event.stopPropagation();
    if (action === "back") onBack();
    return true;
  };
}

/** A search with no project to search. `fill` centres the message in a palette of fixed height. */
export function NoProject(props: { placeholder: string; fill?: boolean; onBack: () => void }) {
  let message!: HTMLDivElement;
  onSettled(() => message.focus());
  const takeBack = backKeys(() => props.onBack());
  return (
    <CommandPaletteContent
      inputProps={{ disabled: true, placeholder: props.placeholder, value: "" }}
      footerActionLabel="Open file"
      showBackHint={false}
      escapeLabel="Back"
      panelSize={props.fill === true ? "fill" : "list"}
    >
      <div
        ref={message}
        class={props.fill === true ? "m-auto outline-none" : "outline-none"}
        tabindex={-1}
        onKeyDown={(event) => void takeBack(event)}
      >
        <PaletteEmptyState message="Open a project to search its files." />
      </div>
    </CommandPaletteContent>
  );
}

function ProjectFiles(props: {
  session: IThreadSession | null;
  cwd: string;
  onBack: () => void;
  onClose: () => void;
}) {
  const title = useSelect(projectName, () => props.session);
  const dispatch = useDispatch();
  return (
    <FileSearch
      cwd={props.cwd}
      heading={title() ?? undefined}
      onBack={() => props.onBack()}
      onChoose={(path) => {
        const session = props.session;
        if (session === null) return;
        props.onClose();
        void dispatch(openFile, session.$Id, path, null);
      }}
    />
  );
}

const FILE_TEXTS = {
  Label: "Search files",
  Placeholder: "Search files…",
  Action: "Open file",
  Indexing: "Indexing workspace files…",
  Searching: "Searching workspace files…",
  None: "No files found.",
  NoMatch: "No matching files.",
};
const IMAGE_TEXTS: typeof FILE_TEXTS = {
  Label: "Search image files",
  Placeholder: "Search image files…",
  Action: "Select icon",
  Indexing: "Indexing project files…",
  Searching: "Searching project files…",
  None: "No image files found.",
  NoMatch: "No matching image files.",
};

// Follows ProjectFaviconThumbnail.tsx in apps/web/src/components/settings.
function ImageThumbnail(props: { cwd: string; path: string }) {
  const [visible, setVisible] = createSignal(false);
  const [loaded, setLoaded] = createSignal(false);
  const watch = cleanupRef((element: HTMLElement) => {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      setVisible(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  });
  return (
    <span ref={watch} class="relative flex size-8 shrink-0 items-center justify-center">
      <Show when={!loaded()}>
        <FileIcon path={props.path} class={ITEM_ICON_CLASS} />
      </Show>
      <Show when={visible()}>
        <SignedImage
          cwd={props.cwd}
          path={props.path}
          loaded={loaded()}
          onLoaded={(shown) => setLoaded(shown)}
        />
      </Show>
    </span>
  );
}

function SignedImage(props: {
  cwd: string;
  path: string;
  loaded: boolean;
  onLoaded: (loaded: boolean) => void;
}) {
  const media = untrack(() =>
    useMediaUrl({ _tag: "draft-workspace-file", cwd: props.cwd, path: props.path }),
  );
  const [failed, setFailed] = createSignal<string | null>(null);
  const url = () => (media.state.Url === failed() ? null : media.state.Url);
  return (
    <Show when={url()}>
      {(src) => (
        <img
          alt=""
          class={`absolute max-h-8 max-w-8 rounded-sm object-contain ${props.loaded ? "" : "invisible"}`}
          decoding="async"
          src={src()}
          onLoad={() => props.onLoaded(true)}
          onError={() => {
            setFailed(src());
            props.onLoaded(false);
          }}
        />
      )}
    </Show>
  );
}

/** A search over the files of `cwd`, or over its images. */
export function FileSearch(props: {
  cwd: string;
  heading: string | undefined;
  images?: boolean;
  /** Returns to the view it came from. Without one, only the dialog's own close leaves it. */
  onBack?: () => void;
  onChoose: (path: string) => void;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const texts = () => (props.images === true ? IMAGE_TEXTS : FILE_TEXTS);
  const found = useProvider(ProjectFileSearch, emptyFileSearch);
  const foundState = useEntity(found);
  const dispatch = useDispatch();
  const listId = createUniqueId();
  const [query, setQuery] = createSignal("");
  const [highlighted, setHighlighted] = createSignal<string | null>(null);
  const [list, setList] = createSignal<HTMLElement>();
  const [slow, setSlow] = createSignal(false);

  const search = (next: string) =>
    void dispatch(
      searchProjectFiles,
      found,
      environmentState().EnvironmentId,
      props.cwd,
      next,
      props.images === true,
    );
  onSettled(() => search(""));

  const pending = () => foundState().Query !== normalizeFileQuery(query());
  const matchedQuery = () => foundState().Query ?? "";
  const searched = () => /\S/.test(matchedQuery());
  const matches = createMemo(() =>
    getProjectFilePickerMatches(
      foundState().Entries as Parameters<typeof getProjectFilePickerMatches>[0],
      matchedQuery(),
    ),
  );
  const keptRows = () => pending() && matches().length > 0;
  createEffect(keptRows, (kept) => {
    if (!kept) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), PENDING_NOTE_DELAY_MS);
    return () => clearTimeout(timer);
  });
  const searchingKeptRows = () => keptRows() && slow();
  const activeIndex = () => {
    if (searchingKeptRows() || matches().length === 0) return null;
    return Math.max(
      0,
      matches().findIndex((match) => match.path === highlighted()),
    );
  };
  createEffect(activeIndex, (index) => {
    if (index !== null)
      untrack(list)?.querySelector(`[data-row="${index}"]`)?.scrollIntoView({ block: "nearest" });
  });

  const choose = (path: string | undefined) => {
    if (path !== undefined && !pending()) props.onChoose(path);
  };
  const takeBack = backKeys(() => props.onBack?.());
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (props.onBack !== undefined && takeBack(event)) return;
    const step = arrowStep(event.key);
    if (step !== null) {
      event.preventDefault();
      const index = activeIndex();
      if (index === null) return;
      const next = stepHighlight(index, matches().length, step) ?? 0;
      setHighlighted(matches()[next]!.path);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const index = activeIndex();
      if (index !== null) choose(matches()[index]?.path);
    }
  };
  const pendingMessage = () => (query().trim() === "" ? texts().Indexing : texts().Searching);
  const emptyMessage = () => {
    if (pending()) return pendingMessage();
    if (foundState().Error !== null) return foundState().Error!;
    return query().trim() === "" ? texts().None : texts().NoMatch;
  };
  const rowId = (index: number) => `${listId}-${index}`;

  return (
    <CommandPaletteContent
      inputProps={{
        "aria-label": texts().Label,
        dir: "ltr",
        placeholder: texts().Placeholder,
        "aria-controls": matches().length > 0 ? listId : undefined,
        "aria-activedescendant": activeIndex() === null ? undefined : rowId(activeIndex()!),
        value: query(),
        onInput: (event) => {
          const next = event.currentTarget.value;
          setHighlighted(null);
          setQuery(next);
          search(next);
        },
        onKeyDown,
      }}
      footerActionLabel={searchingKeptRows() ? null : texts().Action}
      footerTrailing={
        <Show when={searchingKeptRows()}>
          <span class="flex items-center gap-1.5 text-xs">
            <Spinner size="xs" tone="muted" />
            {pendingMessage()}
          </span>
        </Show>
      }
      showBackHint={false}
      escapeLabel={props.onBack === undefined ? "Close" : "Back"}
      panelSize="tall-list"
    >
      <Show when={matches().length > 0} fallback={<PaletteEmptyState message={emptyMessage()} />}>
        <CommandList id={listId} ref={setList}>
          <CommandGroup label={props.heading}>
            <For each={matches()}>
              {(match, index) => (
                <PaletteResultRow
                  id={rowId(index())}
                  index={index()}
                  active={activeIndex() === index()}
                  icon={
                    <Show
                      when={props.images}
                      fallback={<FileIcon path={match.path} class={ITEM_ICON_CLASS} />}
                    >
                      <ImageThumbnail cwd={props.cwd} path={match.path} />
                    </Show>
                  }
                  title={
                    <>
                      <span class="truncate">
                        <MatchedText
                          text={match.name}
                          indices={match.nameMatchIndices}
                          searched={searched()}
                        />
                      </span>
                      <span class={PATH}>
                        <MatchedText
                          text={match.path}
                          indices={match.pathMatchIndices}
                          searched={searched()}
                        />
                      </span>
                    </>
                  }
                  onHover={() => setHighlighted(match.path)}
                  onChoose={() => choose(match.path)}
                />
              )}
            </For>
          </CommandGroup>
        </CommandList>
      </Show>
    </CommandPaletteContent>
  );
}
