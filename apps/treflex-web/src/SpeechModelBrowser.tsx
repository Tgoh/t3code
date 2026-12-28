// Follows SpeechModelBrowser and ModelCard in VoiceSettingsPanel.tsx, ModelBenchmarks in
// SpeechModelComparison.tsx and ModelCatalogToolbar.tsx, in apps/web/src/components/settings.
import type { JSX } from "@solidjs/web";
import { speechLanguageLabel } from "@t3tools/client-runtime/speech-model-search";
import {
  AuthFilesystemReadScope,
  AuthSettingsWriteScope,
  type EnvironmentSpeechStatus,
  sessionGrantsScope,
  type SpeechBenchmarkTier,
} from "@t3tools/contracts";
import { foldSearchText } from "@t3tools/shared/path";
import {
  recommendSpeechModels,
  speechModelDownloadPercent,
  type SpeechRecommendationRole,
} from "@t3tools/shared/speech";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import Dictation from "./Dictation";
import Environment from "./Environment";
import {
  ArrowDownUp,
  AudioLines,
  Check,
  Download,
  Languages,
  Search,
  Star,
  Trash2,
  Unplug,
  X,
} from "./icons";
import type { IVoiceModel } from "./Infrastructure/dictation";
import { SettingsRowFrame } from "./SettingsView";
import {
  accuracyLanguage,
  filterSpeechModels,
  type ISpeechModelSort,
  orderSpeechLanguages,
  preferredSpeechLanguages,
} from "./speechModelList";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import {
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  openMenuFromKeys,
} from "./ui/Menu";
import { Presence } from "./ui/Presence";
import {
  cancelDownload,
  downloadModel,
  linkModels,
  megabytes,
  removeModel,
  selectModel,
} from "./VoiceModels";

const label = (code: string) => speechLanguageLabel(code, "en");
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

const SORTS: Record<ISpeechModelSort, string> = {
  recommended: "Recommended",
  size: "Smallest",
  accuracy: "Most accurate",
  speed: "Fastest",
};

const ROLES: Record<SpeechRecommendationRole, { Label: string; Tip: string }> = {
  recommended: {
    Label: "Recommended",
    Tip: "Balanced accuracy and speed for your selected languages on Handy’s reference benchmarks.",
  },
  faster: {
    Label: "Faster",
    Tip: "Quicker than Recommended on this reference tier, with useful accuracy.",
  },
  accurate: {
    Label: "More accurate",
    Tip: "Higher accuracy with a longer reference processing budget for your selected languages.",
  },
};

export function SpeechModelBrowser(props: {
  status: Extract<EnvironmentSpeechStatus, { supported: true }>;
}) {
  const environmentState = useEntity(useProvider(Environment));
  const voice = useProvider(Dictation);
  const voiceState = useEntity(voice);
  const dispatch = useDispatch();
  const [search, setSearch] = createSignal("");
  const [sort, setSort] = createSignal<ISpeechModelSort>("recommended");
  const [downloadedOnly, setDownloadedOnly] = createSignal(false);
  const [picked, setPicked] = createSignal<string[] | null>(null);
  const [requested, setRequested] = createSignal<string | null>(null);
  const [path, setPath] = createSignal("");

  const preferred = preferredSpeechLanguages();
  const models = () => voiceState().Models ?? [];
  const spoken = createMemo(() =>
    orderSpeechLanguages([...new Set(models().flatMap((model) => model.languages))], preferred),
  );
  const languages = () => {
    const own = preferred.find((code) => spoken().includes(code));
    return picked() ?? (own === undefined ? [] : [own]);
  };
  const tier = () => props.status.benchmarkTier;
  const recommendations = createMemo(() => recommendSpeechModels(models(), languages(), tier()));
  const shown = createMemo(() =>
    filterSpeechModels(
      models(),
      {
        Search: search(),
        Languages: languages(),
        DownloadedOnly: downloadedOnly(),
        Sort: sort(),
        Tier: tier(),
      },
      recommendations(),
    ),
  );

  const grants = (scope: Parameters<typeof sessionGrantsScope>[1]) =>
    sessionGrantsScope(environmentState().Session, scope);
  const downloading = useInFlight(downloadModel, () => voiceState());
  const selecting = useInFlight(selectModel, () => voiceState());
  const cancelling = useInFlight(cancelDownload, () => voiceState());
  const removing = useInFlight(removeModel, () => voiceState());
  const linking = useInFlight(linkModels, () => voiceState());
  const changing = () => selecting() || cancelling() || removing() || linking();
  const busy = () =>
    changing() ||
    downloading() ||
    !grants(AuthSettingsWriteScope) ||
    models().some((model) => model.state === "downloading" || model.state === "verifying");

  const link = async () => {
    if (await dispatch(linkModels, voice, path())) setPath("");
  };
  return (
    <SettingsRowFrame
      settingId="speechModels"
      title="Models"
      description={`Grades and seconds per 30 s use Handy’s reference ${tier() === "cpu" ? "CPU" : "GPU"}, not your hardware. Select languages for balanced recommendations.`}
    >
      <div class="@container/voice-models">
        <div class="mt-3 flex min-w-0 gap-2">
          <InputGroup class="min-w-0 flex-1 **:[input]:h-9 sm:**:[input]:h-8">
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              role="searchbox"
              aria-label="Search transcription models"
              placeholder="Search models"
              value={search()}
              onInput={(event) => setSearch(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.isComposing || search() === "") return;
                event.preventDefault();
                event.stopPropagation();
                setSearch("");
              }}
            />
          </InputGroup>
          <LanguageFilter all={spoken()} selected={languages()} onSelect={setPicked} />
          <SortMenu
            sort={sort()}
            language={accuracyLanguage(languages())}
            onSort={setSort}
            downloadedOnly={downloadedOnly()}
            onDownloadedOnly={setDownloadedOnly}
          />
        </div>
        <div
          class="mt-2 mb-2 max-h-96 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border/60"
          role="region"
          aria-label="Transcription models"
          tabindex={0}
        >
          <Show when={shown().length === 0}>
            <p class="m-0 px-3 py-3 text-sm text-muted-foreground">
              {voiceState().Models === null ? "Loading models…" : "No models match."}
            </p>
          </Show>
          <For each={shown()} keyed={(model) => model.id}>
            {(model) => (
              <ModelCard
                model={model()}
                languages={languages()}
                role={recommendations().get(model().id)}
                tier={tier()}
                starting={downloading() && requested() === model().id}
                busy={busy()}
                canCancel={grants(AuthSettingsWriteScope) && !changing()}
                onDownload={() => {
                  setRequested(model().id);
                  void dispatch(downloadModel, voice, model().id, false);
                }}
                onSelect={() => void dispatch(selectModel, voice, model().id)}
                onCancel={() => void dispatch(cancelDownload, voice, model().id)}
                onRemove={() => void dispatch(removeModel, voice, model().id)}
              />
            )}
          </For>
        </div>
        <Show when={props.status.supportsModelLinking && grants(AuthFilesystemReadScope)}>
          <form
            class="mb-3.5 flex flex-col items-start gap-2 @min-[28rem]/voice-models:flex-row @min-[28rem]/voice-models:items-center"
            onSubmit={(event) => {
              event.preventDefault();
              void link();
            }}
          >
            <div class="w-full min-w-0 flex-1">
              <Input
                size="compact"
                aria-label="Path to a model file or folder already on this environment"
                placeholder="Already downloaded elsewhere? Paste the model file or folder path"
                dir="ltr"
                value={path()}
                onInput={(event) => setPath(event.currentTarget.value)}
              />
            </div>
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={busy() || path().trim() === ""}
            >
              Use existing
            </Button>
          </form>
        </Show>
      </div>
    </SettingsRowFrame>
  );
}

const WIDE_LABEL = "hidden truncate @min-[34rem]/voice-models:inline";

function ToolbarMenu(props: {
  label: string;
  icon: JSX.Element;
  text: string;
  onOpen?: () => void;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal<HTMLButtonElement | null>(null);
  const toggle = (trigger: HTMLButtonElement) => {
    if (open() === null) props.onOpen?.();
    setOpen(open() === null ? trigger : null);
  };
  return (
    <>
      <Button
        variant="outline"
        class="max-w-56"
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open() === null ? "false" : "true"}
        onClick={(event) => toggle(event.currentTarget)}
        onKeyDown={(event) => {
          const trigger = event.currentTarget;
          openMenuFromKeys(event, () => toggle(trigger));
        }}
      >
        {props.icon}
        <span class={WIDE_LABEL}>{props.text}</span>
      </Button>
      <Presence when={open()} keyed>
        {(trigger) => (
          <MenuPopup anchor={trigger()} align="end" onClose={() => setOpen(null)}>
            {props.children}
          </MenuPopup>
        )}
      </Presence>
    </>
  );
}

function LanguageFilter(props: {
  all: readonly string[];
  selected: readonly string[];
  onSelect: (languages: string[]) => void;
}) {
  const [query, setQuery] = createSignal("");
  const needle = () => foldSearchText(query().trim());
  const matching = () =>
    props.all.filter(
      (code) =>
        needle() === "" ||
        code.toLowerCase().includes(needle()) ||
        foldSearchText(label(code)).includes(needle()),
    );
  const text = () =>
    props.selected.length === 0 ? "All languages" : props.selected.map(label).join(", ");
  return (
    <ToolbarMenu
      label={`Filter by language: ${text()}`}
      icon={<Languages />}
      text={text()}
      onOpen={() => setQuery("")}
    >
      <label class="block min-w-0 shrink-0 cursor-text px-2 pt-1.5 pb-1">
        <div class="relative -translate-y-px border-b border-border/70 pb-1.5 transition-colors focus-within:border-ring">
          <Search
            aria-hidden="true"
            class="pointer-events-none absolute top-1.5 left-0 size-4 shrink-0 text-muted-foreground/55"
          />
          <Input
            unstyled
            size="sm"
            autofocus
            class="rounded-none bg-transparent text-sm [&_input]:h-6.5 [&_input]:pl-5 [&_input]:font-sans [&_input]:leading-6.5"
            placeholder="Search languages"
            aria-label="Search languages"
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </div>
      </label>
      <div role="group" aria-label="Browse models by language" class="max-h-72 overflow-y-auto">
        <Show when={needle() === ""}>
          <MenuCheckboxItem
            checked={props.selected.length === 0}
            onCheckedChange={() => props.onSelect([])}
          >
            All languages
          </MenuCheckboxItem>
        </Show>
        <For each={matching()}>
          {(code) => (
            <MenuCheckboxItem
              checked={props.selected.includes(code)}
              onCheckedChange={(on) =>
                props.onSelect(
                  on
                    ? [...props.selected, code]
                    : props.selected.filter((language) => language !== code),
                )
              }
            >
              {label(code)}
            </MenuCheckboxItem>
          )}
        </For>
        <Show when={matching().length === 0}>
          <p class="m-0 px-2 py-1.5 text-sm text-muted-foreground">No languages match.</p>
        </Show>
      </div>
    </ToolbarMenu>
  );
}

function SortMenu(props: {
  sort: ISpeechModelSort;
  /** The language "Most accurate" ranks by. */
  language: string;
  onSort: (sort: ISpeechModelSort) => void;
  downloadedOnly: boolean;
  onDownloadedOnly: (on: boolean) => void;
}) {
  return (
    <ToolbarMenu
      label={`Sort and filter models: ${SORTS[props.sort]}${props.downloadedOnly ? ", downloaded only" : ""}`}
      icon={<ArrowDownUp />}
      text={SORTS[props.sort]}
    >
      <MenuGroup>
        <MenuGroupLabel>Sort by</MenuGroupLabel>
        <MenuRadioGroup
          value={props.sort}
          onValueChange={(value) => props.onSort(value as ISpeechModelSort)}
        >
          <For each={Object.keys(SORTS) as ISpeechModelSort[]}>
            {(sort) => (
              <MenuRadioItem value={sort} closeOnClick>
                <span class="flex items-center justify-between gap-3">
                  {sort === "accuracy" ? `Most accurate in ${label(props.language)}` : SORTS[sort]}
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            )}
          </For>
        </MenuRadioGroup>
      </MenuGroup>
      <MenuSeparator />
      <MenuCheckboxItem checked={props.downloadedOnly} onCheckedChange={props.onDownloadedOnly}>
        Downloaded only
      </MenuCheckboxItem>
    </ToolbarMenu>
  );
}

function ModelCard(props: {
  model: IVoiceModel;
  languages: readonly string[];
  role: SpeechRecommendationRole | undefined;
  tier: SpeechBenchmarkTier | undefined;
  /** Its download was asked for and the server hasn't listed it as downloading yet. */
  starting: boolean;
  busy: boolean;
  canCancel: boolean;
  onDownload: () => void;
  onSelect: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const state = () =>
    props.starting && props.model.state === "downloadable" ? "downloading" : props.model.state;
  const arriving = () => state() === "downloading" || state() === "verifying";
  const percent = () => speechModelDownloadPercent(props.model.downloaded ?? 0, props.model.size);
  const removal = () =>
    props.model.linkedFrom === undefined
      ? `Delete ${props.model.name}`
      : `Stop using your ${props.model.name} file; the file stays on disk`;
  return (
    <div class="@container/model px-3 py-3">
      <div class="flex flex-col gap-2.5 @min-[28rem]/model:flex-row @min-[28rem]/model:items-start @min-[28rem]/model:gap-4">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-sm leading-5 font-medium">{props.model.name}</span>
            <Show when={props.role}>
              {(role) => (
                <Badge variant="outline" data-tip={ROLES[role()].Tip}>
                  <Star class="mr-1 size-3" />
                  {ROLES[role()].Label}
                </Badge>
              )}
            </Show>
            <Show when={props.model.supportsStreaming}>
              <Badge
                variant="outline"
                data-tip="This model can transcribe speech while you record."
              >
                <AudioLines class="mr-1 size-3" />
                Streaming
              </Badge>
            </Show>
            <Show when={props.model.supportsTranslation}>
              <Badge
                variant="outline"
                data-tip="Can write English text from speech in another language. Turn on Translate to English to use it."
              >
                <Languages class="mr-1 size-3" />
                Translate
              </Badge>
            </Show>
          </div>
          <Show when={props.model.description}>
            <p class="m-0 mt-0.5 text-xs leading-normal text-muted-foreground">
              {props.model.description}
            </p>
          </Show>
          <Show when={props.model.linkedFrom}>
            <p class="m-0 mt-0.5 text-2xs break-all text-muted-foreground">
              Using your file at {props.model.linkedFrom}
            </p>
          </Show>
          <Benchmarks model={props.model} languages={props.languages} tier={props.tier} />
          <Show when={arriving()}>
            <div class="mt-2">
              <div
                role="progressbar"
                aria-label={`${props.model.name} download progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent()}
                class="h-1 overflow-hidden rounded-full bg-muted forced-colors:border"
              >
                <div
                  class="h-full bg-primary transition-[width] duration-200 forced-colors:bg-[Highlight]"
                  style={{ width: `${percent()}%` }}
                />
              </div>
              <p class="m-0 mt-1 text-2xs text-muted-foreground">
                {state() === "verifying" ? "Verifying download…" : `${percent()}% downloaded`}
              </p>
            </div>
          </Show>
        </div>
        <div class="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
          <Show when={arriving()}>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={`Cancel ${props.model.name} download`}
              disabled={!props.canCancel}
              onClick={() => props.onCancel()}
            >
              <X class="size-3.5" />
            </Button>
          </Show>
          <Show when={state() === "downloadable"}>
            <Button
              size="sm"
              variant="outline"
              disabled={props.busy}
              onClick={() => props.onDownload()}
            >
              <Download />
              Download
            </Button>
          </Show>
          <Show when={state() === "installed"}>
            <Show
              when={props.model.active}
              fallback={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={props.busy}
                  onClick={() => props.onSelect()}
                >
                  Use model
                </Button>
              }
            >
              <Button size="sm" variant="secondary" disabled>
                <Check />
                Selected
              </Button>
            </Show>
            <Button
              size="icon-sm"
              variant="outline"
              disabled={props.busy}
              aria-label={removal()}
              data-tip={removal()}
              onClick={() => props.onRemove()}
            >
              <Show when={props.model.linkedFrom} fallback={<Trash2 />}>
                <Unplug />
              </Show>
            </Button>
          </Show>
        </div>
      </div>
    </div>
  );
}

function Benchmarks(props: {
  model: IVoiceModel;
  languages: readonly string[];
  tier: SpeechBenchmarkTier | undefined;
}) {
  const data = () => props.model.benchmark;
  const scored = () => {
    const held = data();
    if (held === undefined) return [];
    if (props.languages.length > 0) return props.languages;
    const { languages } = props.model;
    return [languages.find((code) => held.accuracy[code]) ?? languages[0]].filter(
      (code) => code !== undefined,
    );
  };
  const seconds = () => (props.tier === undefined ? undefined : data()?.secondsPer30s[props.tier]);
  const count = () => props.model.languages.length;
  return (
    <div class="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
      <For each={scored()}>
        {(code) => (
          <span>
            {label(code)}:{" "}
            <Show when={data()?.accuracy[code]} fallback="not benchmarked">
              {(score) => (
                <>
                  <strong class="font-medium text-foreground">{score().grade}</strong> (
                  {decimal.format(score().errorPercent)}% error)
                </>
              )}
            </Show>
          </span>
        )}
      </For>
      <Show when={data() !== undefined}>
        <span>
          Speed:{" "}
          <Show
            when={typeof seconds() === "number"}
            fallback={seconds() === null ? "not benchmarked" : "update server for this benchmark"}
          >
            <strong class="font-medium text-foreground">{decimal.format(seconds() ?? 0)} s</strong>{" "}
            / 30 s
          </Show>
        </span>
      </Show>
      <Show when={count() > 1 || data() === undefined}>
        <span>{count() > 1 ? `${count()} languages` : label(props.model.languages[0] ?? "")}</span>
      </Show>
      <span>{megabytes(props.model.size)}</span>
    </div>
  );
}
