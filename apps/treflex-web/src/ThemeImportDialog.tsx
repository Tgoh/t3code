// Follows apps/web/src/components/settings/ThemeImportDialog.tsx.
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import Environment from "./Environment";
import { errorText } from "./errorText";
import { Download, Plus } from "./icons";
import {
  type IJsonToken,
  jsonTokens,
  oversizedTheme,
  pairThemes,
  parseTheme,
  sortThemes,
  versionedCopy,
} from "./themeImport";
import { applyTheme, installTheme, removeThemes, updateTheme } from "./ThemeLibrary";
import { onlyScheme } from "./themes";
import { ThemeSearchSection } from "./ThemeSearchSection";
import { Alert } from "./ui/Alert";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  focusInput,
} from "./ui/Dialog";
import { stackedThreadToast, toastManager } from "./ui/toastStore";

const MAX_HIGHLIGHTED = 20_000;
const PLACEHOLDER = `{
  "version": 1,
  "name": "Rosewood",
  "appearance": "light",
  "colors": { ... }
}`;

const TOKEN_COLORS: Record<IJsonToken["Kind"], string> = {
  plain: "",
  key: "text-[var(--app-theme-accent,var(--color-blue-600))]",
  string: "text-[var(--app-theme-message-action,var(--color-emerald-600))]",
  number: "text-[var(--app-theme-secondary-foreground,var(--color-amber-600))]",
  word: "text-[var(--app-theme-accent-surface-foreground,var(--color-violet-600))]",
};

const JSON_TEXT = "p-3 font-mono text-xs leading-5";

function JsonField(props: { id: string; value: string; onInput: (value: string) => void }) {
  let highlight: HTMLPreElement | undefined;
  const plain = () => props.value.length > MAX_HIGHLIGHTED;
  const tokens = createMemo(() => (plain() ? [] : jsonTokens(props.value)));
  return (
    <div class="relative overflow-hidden rounded-xl border border-input bg-background shadow-xs/5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/24 focus-within:ring-inset">
      <pre
        ref={(element) => {
          highlight = element;
        }}
        aria-hidden="true"
        class={`pointer-events-none absolute inset-0 m-0 overflow-hidden break-words whitespace-pre-wrap text-foreground ${JSON_TEXT}`}
      >
        <code>
          <For each={tokens()}>
            {(token) => <span class={TOKEN_COLORS[token.Kind]}>{token.Text}</span>}
          </For>
          {/* A <pre> drops one trailing line break, which the field shows as a line. */}
          {props.value.endsWith("\n") ? "\n" : ""}
        </code>
      </pre>
      <textarea
        id={props.id}
        aria-label="Theme JSON"
        class={`relative z-10 block min-h-44 w-full resize-y overflow-auto border-0 bg-transparent caret-foreground outline-none selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground ${JSON_TEXT} ${plain() ? "text-foreground" : "text-transparent"}`}
        placeholder={PLACEHOLDER}
        spellcheck="false"
        value={props.value}
        onInput={(event) => props.onInput(event.currentTarget.value)}
        onScroll={(event) => {
          if (highlight === undefined) return;
          highlight.scrollTop = event.currentTarget.scrollTop;
          highlight.scrollLeft = event.currentTarget.scrollLeft;
        }}
      />
    </div>
  );
}

function announce(title: string, description: string) {
  toastManager.add(stackedThreadToast({ type: "success", title, description }));
}

interface IConflict {
  Themes: readonly ThemeDefinition[];
  /** The file a single theme came from, whose name its copy takes. */
  FileName: string | null;
}

export function ThemeImportDialog(props: { onClose: () => void }) {
  const id = createUniqueId();
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const dispatch = useDispatch();
  const [json, setJson] = createSignal("");
  const [fileName, setFileName] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [reading, setReading] = createSignal(false);
  const [dropping, setDropping] = createSignal(false);
  const [conflict, setConflict] = createSignal<IConflict | null>(null);
  let fileInput: HTMLInputElement | undefined;
  let closed = false;
  // Choosing files again replaces a read that's still running.
  let request = 0;
  onCleanup(() => {
    closed = true;
  });
  const saved = () =>
    JSON.parse(JSON.stringify(environmentState().Local.Themes.Saved)) as ThemeDefinition[];

  const announceMany = (themes: readonly ThemeDefinition[], updated: boolean) => {
    if (themes.length === 0) return;
    const verb = updated ? "updated" : "added";
    announce(
      themes.length === 1 ? `${themes[0]!.label} ${verb}` : `${themes.length} themes ${verb}`,
      themes.map((theme) => theme.label).join(", "),
    );
  };

  const readOne = async (file: File) => {
    const run = ++request;
    const oversized = oversizedTheme(file.size);
    setReading(oversized === null);
    setError(oversized);
    if (oversized !== null) return;
    const text = await file.text().catch(() => null);
    if (closed || run !== request) return;
    setReading(false);
    if (text === null) {
      setError("Could not read that file. Paste the JSON below instead.");
      return;
    }
    setJson(text);
    setFileName(file.name);
  };

  const readMany = async (files: readonly File[]) => {
    const run = ++request;
    setReading(true);
    const failures: string[] = [];
    const parsed: { theme: ThemeDefinition; sourceName: string }[] = [];
    for (const file of files) {
      const oversized = oversizedTheme(file.size);
      const read =
        oversized !== null
          ? { Refused: oversized }
          : await file.text().then(parseTheme, (cause: unknown) => ({ Refused: errorText(cause) }));
      if ("Refused" in read) failures.push(`${file.name}: ${read.Refused}`);
      else parsed.push({ theme: read.Theme, sourceName: file.name });
    }
    if (closed || run !== request) return;
    const sorted = sortThemes(pairThemes(parsed), saved());
    const added: ThemeDefinition[] = [];
    for (const theme of sorted.New) {
      const failure = await dispatch(installTheme, environment, theme);
      if (failure === null) added.push(theme);
      else failures.push(`${theme.label}: ${failure ?? "could not install"}`);
    }
    announceMany(added, false);
    if (closed || run !== request) return;
    setReading(false);
    setError(failures.length > 0 ? failures.join("; ") : null);
    if (sorted.Installed.length > 0) setConflict({ Themes: sorted.Installed, FileName: null });
    else if (added.length > 0 && failures.length === 0) props.onClose();
  };

  const read = (files: readonly File[]) => {
    if (files.length === 1) void readOne(files[0]!);
    else if (files.length > 1) void readMany(files);
  };

  const resolve = async (mode: "update" | "copy") => {
    const held = conflict();
    if (held === null) return;
    const failures: string[] = [];
    const done: ThemeDefinition[] = [];
    for (const theme of held.Themes) {
      const themes = saved();
      const collection = themes.find((existing) => existing.id === theme.id)?.collection;
      const next =
        mode === "update"
          ? { Theme: collection ? { ...theme, collection } : theme }
          : versionedCopy(theme, themes, held.FileName);
      const failure =
        "Refused" in next
          ? next.Refused
          : await dispatch(mode === "update" ? updateTheme : installTheme, environment, next.Theme);
      if (failure === null && "Theme" in next) done.push(next.Theme);
      else failures.push(`${theme.label}: ${failure ?? "failed"}`);
    }
    announceMany(done, mode === "update");
    if (closed) return;
    setConflict(null);
    if (failures.length > 0) setError((before) => [before, ...failures].filter(Boolean).join("; "));
    else if (error() === null) props.onClose();
  };

  const add = async () => {
    const oversized = oversizedTheme(new TextEncoder().encode(json()).byteLength);
    const parsed = oversized === null ? parseTheme(json()) : { Refused: oversized };
    if ("Refused" in parsed) {
      setError(parsed.Refused);
      return;
    }
    const sorted = sortThemes([parsed.Theme], saved());
    setError(null);
    if (sorted.Installed.length > 0) {
      setConflict({ Themes: sorted.Installed, FileName: fileName() });
      return;
    }
    const theme = sorted.New[0]!;
    const failure = await dispatch(installTheme, environment, theme);
    if (failure !== null) {
      if (failure !== undefined) setError(failure);
      return;
    }
    if (!(await dispatch(applyTheme, environment, theme))) {
      await dispatch(removeThemes, environment, [theme.id]);
      setError("Theme added, but it could not be selected. Try again.");
      return;
    }
    const scheme = onlyScheme(theme);
    announce(
      `${theme.label} added`,
      scheme === null ? "It’s now active." : `It’s now your ${scheme} theme.`,
    );
    props.onClose();
  };

  const dropHandlers = {
    onDragEnter: (event: DragEvent) => {
      event.preventDefault();
      setDropping(true);
    },
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setDropping(true);
    },
    onDragLeave: (event: DragEvent & { currentTarget: HTMLElement }) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
        return;
      setDropping(false);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setDropping(false);
      read([...(event.dataTransfer?.files ?? [])]);
    },
  };

  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup class="max-w-3xl overflow-hidden" initialFocus={focusInput}>
        <DialogHeader>
          <DialogTitle>Add a theme</DialogTitle>
        </DialogHeader>
        <DialogPanel class="space-y-4">
          <ThemeSearchSection
            onInstalled={(themes, updated) => {
              announceMany(themes, updated);
              props.onClose();
            }}
          />
          <div class="flex items-center gap-3" aria-hidden="true">
            <div class="h-px flex-1 bg-border" />
            <span class="text-2xs tracking-wider text-muted-foreground uppercase">
              or import a file
            </span>
            <div class="h-px flex-1 bg-border" />
          </div>
          <Show
            when={conflict()}
            fallback={
              <div class="space-y-4">
                <div
                  class={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-3 py-3 transition-colors ${dropping() ? "border-ring bg-accent/20" : "border-border/80 bg-muted/20"}`}
                  {...dropHandlers}
                >
                  <div class="min-w-0">
                    <p class="m-0 text-sm font-medium">Theme file</p>
                    <p dir="ltr" class="m-0 truncate text-xs text-muted-foreground">
                      {fileName() ?? "Drop T3 Code or VS Code .json files"}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={reading()}
                    onClick={() => fileInput?.click()}
                  >
                    <Download />
                    {reading() ? "Reading…" : "Choose files"}
                  </Button>
                  <input
                    ref={(element) => {
                      fileInput = element;
                    }}
                    type="file"
                    class="hidden"
                    multiple
                    accept=".json,application/json"
                    aria-label="Theme files"
                    onChange={(event) => {
                      const files = [...(event.currentTarget.files ?? [])];
                      event.currentTarget.value = "";
                      read(files);
                    }}
                  />
                </div>
                <div class="space-y-2">
                  <label class="text-sm font-medium" for={id}>
                    Theme JSON
                  </label>
                  <JsonField
                    id={id}
                    value={json()}
                    onInput={(value) => {
                      setJson(value);
                      setError(null);
                    }}
                  />
                </div>
                <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button variant="ghost" onClick={() => props.onClose()}>
                    Cancel
                  </Button>
                  <Button disabled={json().trim() === "" || reading()} onClick={() => void add()}>
                    <Plus />
                    Add theme
                  </Button>
                </div>
              </div>
            }
          >
            {(held) => (
              <div class="space-y-3">
                <div class="rounded-xl border border-border/70 bg-muted/20 p-3">
                  <p class="m-0 text-sm font-medium">Already installed</p>
                  <p class="mx-0 mt-1 mb-0 text-xs text-muted-foreground">
                    {held()
                      .Themes.map((theme) => theme.label)
                      .join(", ")}
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => void resolve("update")}>
                    Update existing
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void resolve("copy")}>
                    Keep both
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConflict(null)}>
                    Back
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => props.onClose()}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </Show>
          <Show when={error()}>
            {(text) => (
              <Alert variant="error" aria-live="polite">
                {text()}
              </Alert>
            )}
          </Show>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
