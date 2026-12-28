// Follows SpeechProviderIcon.tsx, CatalogCombobox.tsx and OpenRouterDictationModel in
// CloudVoiceConfiguration.tsx, in apps/web/src/components/settings.
import { elevenLabsIcon, openRouterIcon, xaiIcon } from "@t3tools/client-runtime/provider-clients";
import type { CloudSpeechProvider } from "@t3tools/contracts";
import { foldSearchText } from "@t3tools/shared/path";
import { createSignal, For, onSettled, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import { PackageIcon, ProviderIcon } from "./brand";
import { CloudCatalog, loadCloudModels } from "./CloudVoice";
import { pickCloudVoice } from "./Dictation";
import Environment from "./Environment";
import { SettingsRowFrame } from "./SettingsView";
import { Button } from "./ui/Button";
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
import { SelectChevron, selectTriggerClass } from "./ui/Select";

const ICONS = { xai: xaiIcon, openrouter: openRouterIcon, elevenlabs: elevenLabsIcon };

export function CloudVoiceIcon(props: { provider: CloudSpeechProvider }) {
  const icon = () => (props.provider === "openai" ? null : ICONS[props.provider]);
  return (
    <Show when={icon()} fallback={<ProviderIcon driver="codex" size={16} />}>
      {(held) => <PackageIcon icon={held()} size={16} />}
    </Show>
  );
}

/** Which of OpenRouter's models dictation uses. */
export function CloudModelRow(props: { model: string }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const catalog = useProvider(CloudCatalog, () => ({ Models: null, Failed: false }));
  const catalogState = useEntity(catalog);
  onSettled(() => void dispatch(loadCloudModels, catalog));
  const [open, setOpen] = createSignal<HTMLButtonElement | null>(null);
  const [query, setQuery] = createSignal("");
  const chosen = () => catalogState().Models?.find((held) => held.id === props.model);
  const delisted = () => catalogState().Models !== null && chosen() === undefined;
  const shown = () => {
    const needle = foldSearchText(query().trim());
    return (catalogState().Models ?? []).filter((held) =>
      [held.name, held.id].some((text) => foldSearchText(text).includes(needle)),
    );
  };
  const pick = (model: string) => {
    if (model !== props.model) void dispatch(pickCloudVoice, environment, "openrouter", model);
    setOpen(null);
  };
  return (
    <SettingsRowFrame
      title="Model"
      description={
        <>
          The OpenRouter model that transcribes your dictation.
          <Show when={delisted()}>
            <span class="mt-1 block text-destructive" role="alert">
              {`OpenRouter no longer lists ${props.model}. Choose another model.`}
            </span>
          </Show>
        </>
      }
      control={
        <Show
          when={catalogState().Models !== null}
          fallback={
            <Show
              when={catalogState().Failed}
              fallback={
                <p role="status" class="m-0 text-sm text-muted-foreground">
                  Loading transcription models…
                </p>
              }
            >
              <Button
                size="sm"
                variant="outline"
                onClick={() => void dispatch(loadCloudModels, catalog)}
              >
                Retry loading models
              </Button>
            </Show>
          }
        >
          <div class="grid w-full min-w-0 gap-1 md:w-64">
            <ComboboxTrigger
              aria-label="OpenRouter model"
              class={selectTriggerClass("sm")}
              onOpen={(trigger) => {
                setQuery("");
                setOpen(open() === null ? trigger : null);
              }}
            >
              <span class="min-w-0 truncate">{chosen()?.name ?? props.model}</span>
              <SelectChevron />
            </ComboboxTrigger>
            <Show when={chosen()}>
              {(held) => <p class="m-0 truncate text-xs text-muted-foreground">{held().id}</p>}
            </Show>
          </div>
          <Presence when={open()} keyed>
            {(trigger) => (
              <Combobox value={props.model}>
                <ComboboxPopup
                  anchor={trigger()}
                  align="end"
                  side="bottom"
                  class="w-80"
                  keepsKeyboardDown
                  onClose={() => setOpen(null)}
                >
                  <ComboboxSearchInput
                    aria-label="Search transcription models"
                    placeholder="Search transcription models"
                    value={query()}
                    onInput={(event) => setQuery(event.currentTarget.value)}
                  />
                  <ComboboxEmpty>
                    {shown().length === 0 ? "No transcription model matches." : null}
                  </ComboboxEmpty>
                  <div class="flex max-h-64 min-h-0 flex-col">
                    <ComboboxList>
                      <For each={shown()} keyed={(held) => held.id}>
                        {(held) => (
                          <ComboboxItem value={held().id} onClick={() => pick(held().id)}>
                            <span class="flex min-w-0 flex-col">
                              <span class="truncate">{held().name}</span>
                              <Show when={held().id !== held().name}>
                                <span class="truncate text-xs text-muted-foreground">
                                  {held().id}
                                </span>
                              </Show>
                            </span>
                          </ComboboxItem>
                        )}
                      </For>
                    </ComboboxList>
                  </div>
                </ComboboxPopup>
              </Combobox>
            )}
          </Presence>
        </Show>
      }
    />
  );
}
