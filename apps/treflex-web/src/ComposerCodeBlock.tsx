import {
  CODE_BLOCK_LANGUAGES,
  codeLanguageEntry,
  filterCodeLanguages,
} from "@t3tools/client-runtime/composer-editor/code-languages";
import { createMemo, createSignal, For, Show } from "solid-js";

import { languageFileName } from "./fileIcons";
import { Check, ChevronDown } from "./icons";
import { FileIcon } from "./Markdown";
import { buttonVariants } from "./ui/Button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "./ui/Combobox";
import { Presence } from "./ui/Presence";

export const COMPOSER_CODE_BLOCK =
  "composer-code-block my-[0.65rem] overflow-hidden rounded-lg border border-border/70 bg-secondary text-start leading-snug first:mt-0 last:mb-0 dark:border-transparent dark:bg-input/32";
export const COMPOSER_CODE_BLOCK_HEADER =
  "flex items-center justify-between gap-2 pt-1.5 pr-1.5 pl-3 select-none";
export const COMPOSER_CODE_BLOCK_PRE = "max-w-full overflow-x-auto px-3 pt-1 pb-2";
export const COMPOSER_CODE_BLOCK_CODE =
  "block min-h-[1lh] font-mono text-(length:--font-size-code,13px) whitespace-pre-wrap text-inherit wrap-anywhere";

const LanguageIcon = (props: { language: string }) => (
  <FileIcon
    path={props.language === "" ? "file.txt" : languageFileName(props.language)}
    class="size-3.5 shrink-0"
  />
);

// Follows ComposerCodeBlockLanguagePicker.tsx in apps/web/src/components/chat.
export function CodeLanguagePicker(props: {
  language: string;
  disabled: boolean;
  onChange: (language: string) => void;
}) {
  const [trigger, setTrigger] = createSignal<HTMLElement | null>(null);
  const [query, setQuery] = createSignal("");
  const label = () => codeLanguageEntry(props.language)?.label ?? props.language;
  const current = () => codeLanguageEntry(props.language)?.id ?? props.language;
  const languages = createMemo(() => {
    const id = current();
    const known = CODE_BLOCK_LANGUAGES.some((entry) => entry.id === id);
    return filterCodeLanguages(
      known ? CODE_BLOCK_LANGUAGES : [{ id, label: id }, ...CODE_BLOCK_LANGUAGES],
      query(),
    );
  });
  const open = (element: HTMLElement) => {
    setQuery("");
    setTrigger(trigger() === null ? element : null);
  };
  const choose = (id: string) => {
    setTrigger(null);
    if (id !== current()) props.onChange(id);
  };
  return (
    <span class="-ml-1.5 flex min-w-0">
      <ComboboxTrigger
        class={buttonVariants({ variant: "ghost-muted", size: "xs" })}
        aria-label={`Code language: ${label()}`}
        disabled={props.disabled}
        onOpen={open}
      >
        <LanguageIcon language={current()} />
        <span class="max-w-40 truncate">{label()}</span>
        <ChevronDown class="opacity-60" />
      </ComboboxTrigger>
      <Presence when={trigger()} keyed>
        {(held) => (
          <Combobox value={current()}>
            <ComboboxPopup
              anchor={held()}
              class="w-56"
              keepsKeyboardDown
              onClose={() => setTrigger(null)}
            >
              <ComboboxSearchInput
                placeholder="Search languages"
                value={query()}
                onInput={(event) => setQuery(event.currentTarget.value)}
              />
              <ComboboxEmpty>
                <Show when={languages().length === 0}>No matching languages.</Show>
              </ComboboxEmpty>
              <ComboboxList>
                <For each={languages()} keyed={(entry) => entry.id}>
                  {(entry) => (
                    <ComboboxItem value={entry().id} onClick={() => choose(entry().id)}>
                      <LanguageIcon language={entry().id} />
                      <span class="min-w-0 flex-1 truncate">{entry().label}</span>
                      <Show when={entry().id === current()}>
                        <Check class="ml-auto" />
                      </Show>
                    </ComboboxItem>
                  )}
                </For>
              </ComboboxList>
            </ComboboxPopup>
          </Combobox>
        )}
      </Presence>
    </span>
  );
}
