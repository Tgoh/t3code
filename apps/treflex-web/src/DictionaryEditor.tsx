// Follows DictionaryEditor in apps/web/src/components/settings/VoiceSettingsPanel.tsx.
import type { SpeechCustomWords } from "@t3tools/contracts";
import { createSignal, For, Show } from "solid-js";

import { Plus, X } from "./icons";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Textarea } from "./ui/Textarea";

const MAX_TERMS = 100;
const MAX_ALIASES = 8;
const MAX_LENGTH = 50;

const normalize = (value: string) => value.replace(/\s+/g, " ").trim().normalize("NFC");
const spellingKey = (value: string) => value.toLocaleLowerCase();
const spellingsOf = (words: SpeechCustomWords) =>
  new Set(words.flatMap(({ term, aliases }) => [term, ...aliases].map(spellingKey)));

type IWords = Array<{ term: string; aliases: string[] }>;

const copyOf = (words: SpeechCustomWords): IWords =>
  words.map(({ term, aliases }) => ({ term, aliases: [...aliases] }));

/** The dictionary with what was typed added, or null where that's nothing new or too much. */
export function withTerms(words: SpeechCustomWords, typed: string): IWords | null {
  const seen = spellingsOf(words);
  const terms = typed
    .split(/[,\n]/)
    .map(normalize)
    .filter((term) => {
      const key = spellingKey(term);
      if (key === "" || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return terms.length === 0 ||
    terms.some((term) => term.length > MAX_LENGTH) ||
    words.length + terms.length > MAX_TERMS
    ? null
    : [...copyOf(words), ...terms.map((term) => ({ term, aliases: [] }))];
}

/** The dictionary with another misspelling of `term`, or null where it can't take that one. */
export function withAlias(words: SpeechCustomWords, term: string, typed: string): IWords | null {
  const alias = normalize(typed);
  const entry = words.find((held) => held.term === term);
  return entry === undefined ||
    entry.aliases.length >= MAX_ALIASES ||
    alias === "" ||
    alias.length > MAX_LENGTH ||
    spellingsOf(words).has(spellingKey(alias))
    ? null
    : copyOf(words).map((held) =>
        held.term === term ? { term, aliases: [...held.aliases, alias] } : held,
      );
}

export function DictionaryEditor(props: {
  /** What the dictionary is called in the controls' names, as "dictionary". */
  label: string;
  words: SpeechCustomWords;
  onChange: (words: IWords) => void;
}) {
  const [typed, setTyped] = createSignal("");
  const [aliasing, setAliasing] = createSignal<string | null>(null);
  let box: HTMLTextAreaElement | undefined;
  const added = () => withTerms(props.words, typed());
  const add = () => {
    const next = added();
    if (next === null) return;
    props.onChange(next);
    setTyped("");
    box?.focus();
  };
  const terms = () => props.words.map((entry) => entry.term);
  return (
    <div class="mt-3 max-w-2xl pb-3.5">
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1 [&_textarea]:placeholder-shown:whitespace-nowrap">
          <Textarea
            ref={(element: HTMLTextAreaElement) => (box = element)}
            rows={1}
            maxlength={5_100}
            placeholder="Add words, separated by commas"
            aria-label={`Add a word or phrase to the ${props.label}`}
            value={typed()}
            onInput={(event) => setTyped(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.isComposing || event.keyCode === 229) return;
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              add();
            }}
          />
        </div>
        <Button variant="outline" disabled={added() === null} onClick={add}>
          <Plus />
          Add
        </Button>
      </div>
      <Show when={props.words.length > 0}>
        <ul
          aria-label={`${props.label} entries`}
          class="mx-0 mt-2.5 mb-0 flex list-none flex-col gap-1.5 p-0 md:flex-row md:flex-wrap"
        >
          <For each={terms()}>
            {(term) => {
              const aliases = () => props.words.find((entry) => entry.term === term)?.aliases ?? [];
              return (
                <li class="flex items-center gap-1 rounded-md border border-border/60 bg-muted/30 py-0.5 ps-2 pe-0.5 text-xs">
                  <bdi class="font-medium">{term}</bdi>
                  <Show when={aliases().length > 0}>
                    <span class="text-muted-foreground">← {aliases().join(", ")}</span>
                  </Show>
                  <Show
                    when={aliasing() === term}
                    fallback={
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        class="ms-auto"
                        disabled={aliases().length >= MAX_ALIASES}
                        aria-label={`Add an alias for ${term}`}
                        onClick={() => setAliasing(term)}
                      >
                        Alias
                      </Button>
                    }
                  >
                    <Input
                      ref={(input: HTMLInputElement) => queueMicrotask(() => input.focus())}
                      maxlength={MAX_LENGTH}
                      aria-label={`Alias for ${term}`}
                      placeholder="Misspelling"
                      class="ms-auto w-32"
                      onBlur={() => setAliasing(null)}
                      onKeyDown={(event) => {
                        if (event.isComposing || event.keyCode === 229) return;
                        if (event.key === "Escape") {
                          event.preventDefault();
                          event.stopPropagation();
                          setAliasing(null);
                        }
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        const next = withAlias(props.words, term, event.currentTarget.value);
                        if (next === null) return;
                        setAliasing(null);
                        props.onChange(next);
                      }}
                    />
                  </Show>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={`Remove ${term}`}
                    onClick={() =>
                      props.onChange(copyOf(props.words).filter((held) => held.term !== term))
                    }
                  >
                    <X />
                  </Button>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </div>
  );
}
