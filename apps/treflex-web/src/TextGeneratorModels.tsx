// Follows TextGeneratorModelsDialog in apps/web/src/components/settings/TextGeneratorsSettings.tsx.
import { foldSearchText } from "@t3tools/shared/path";
import { createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import type { IGeneratorModel } from "./Infrastructure/textGenerators";
import TextGenerators, { readGeneratorModels } from "./TextGenerators";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  focusInput,
} from "./ui/Dialog";
import { Input } from "./ui/Input";
import { RefreshIcon } from "./ui/RefreshIcon";
import { Spinner } from "./ui/Spinner";

const SEARCHED_ABOVE = 8;

/** A saved generator's models. The caller asks for them as it opens this. */
export default function TextGeneratorModels(props: {
  id: string;
  name: string;
  onClose: () => void;
}) {
  const generators = useProvider(TextGenerators);
  const generatorsState = useEntity(generators);
  const dispatch = useDispatch();
  const reading = useInFlight(readGeneratorModels, () => generatorsState());
  const held = () => generatorsState().Models[props.id];
  const list = () => held()?.List ?? null;
  const summary = () => {
    const models = list();
    if (models !== null) {
      return `${models.length} ${models.length === 1 ? "model" : "models"} available. Pick one in a text generation model picker.`;
    }
    return held()?.Error && !reading()
      ? "The model list couldn't load."
      : "Loading the model list.";
  };
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup size="md" initialFocus={focusInput}>
        <DialogHeader>
          <DialogTitle>{props.name} models</DialogTitle>
          <DialogDescription>{summary()}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Show when={!reading() && held()?.Error}>
            {(error) => (
              <p role="alert" class="m-0 text-sm text-destructive wrap-anywhere">
                {error()}
              </p>
            )}
          </Show>
          <Show
            when={list()}
            fallback={
              <Show when={reading()}>
                <Spinner size="md" tone="muted" />
              </Show>
            }
          >
            {(models) => <ModelList models={models()} />}
          </Show>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            variant="outline"
            aria-busy={reading() ? "true" : "false"}
            disabled={reading()}
            onClick={() => void dispatch(readGeneratorModels, generators, props.id, true)}
          >
            <RefreshIcon refreshing={reading()} />
            Refresh
          </Button>
          <DialogClose>Done</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ModelList(props: { models: readonly IGeneratorModel[] }) {
  const [query, setQuery] = createSignal("");
  const shown = () => {
    const needle = foldSearchText(query().trim());
    return props.models.filter(
      (model) =>
        foldSearchText(model.id).includes(needle) || foldSearchText(model.name).includes(needle),
    );
  };
  return (
    <div class="grid gap-2">
      <Show when={props.models.length > SEARCHED_ABOVE}>
        <Input
          type="text"
          role="searchbox"
          enterkeyhint="search"
          placeholder="Search models"
          aria-label="Search models"
          value={query()}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.isComposing || query() === "") return;
            // Prevented, the key doesn't also close the dialog.
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }}
        />
      </Show>
      <div class="max-h-80 overflow-y-auto rounded-lg border">
        <Show
          when={shown().length > 0}
          fallback={<p class="m-0 px-3 py-2 text-sm text-muted-foreground">No models match.</p>}
        >
          <ul role="list" aria-label="Models" class="m-0 list-none p-0">
            <For each={shown()} keyed={(model) => model.id}>
              {(model) => (
                <li class="grid min-w-0 px-3 py-2 text-sm">
                  <span class="truncate">{model().name}</span>
                  <Show when={model().name !== model().id}>
                    <span class="truncate font-mono text-xs text-muted-foreground">
                      {model().id}
                    </span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    </div>
  );
}
