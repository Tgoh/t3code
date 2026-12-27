// Follows PublishRepositoryDialog in apps/web/src/components/GitActionsControl.tsx.
import type { OfferedSourceControlProviders } from "@t3tools/client-runtime/operations/projects";
import type { JSX } from "@solidjs/web";
import {
  createContext,
  createSignal,
  createUniqueId,
  flush,
  For,
  onSettled,
  Show,
  useContext,
} from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";

import { Check, ChevronDown, Globe, Lock } from "./icons";
import { isRepositoryPath, providerLabel } from "./publishProviders";
import PublishRepository, {
  choosePublishProvider,
  FindingPublishHost,
  getDefaultPublishRepository,
  loadPublishProviders,
  publishOption,
  publishRepository,
} from "./PublishRepository";
import { SourceControlIcon } from "./sourceControlIcon";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { Input } from "./ui/Input";
import { createRoving } from "./ui/roving";
import { Spinner } from "./ui/Spinner";
import { Toggle, ToggleGroup } from "./ui/ToggleGroup";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "./ui/Wizard";

const FIELD_LABEL = "text-xs font-medium text-foreground";
const CARD =
  "relative flex cursor-pointer items-center gap-3 rounded-lg border px-3 text-left outline-none transition-[background-color,border-color,box-shadow] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";
const CARD_CHECKED =
  "border-primary bg-background shadow-sm ring-2 ring-inset ring-primary/35 dark:border-transparent dark:bg-primary/10 dark:shadow-none dark:ring-1 dark:ring-primary/30";
const CARD_UNCHECKED =
  "border-border bg-background hover:border-foreground/20 hover:bg-muted/50 dark:border-transparent dark:bg-white/[0.035] dark:hover:bg-accent";
const CARD_UNREADY =
  "relative flex cursor-not-allowed items-center gap-3 rounded-lg border border-border bg-background px-3 py-3 text-left opacity-64 dark:border-transparent dark:bg-white/[0.035]";
const CARD_TITLE = "min-w-0 flex-1 truncate text-sm font-medium text-foreground";
const MESSAGE = "rounded-md border px-3 py-2 text-xs";

const Cards = createContext<ReturnType<typeof createRoving>>();

/** One tab stop, whose arrow keys pick as they move, as Base UI's radio group. */
function RadioCards(props: { labelledBy: string; children: JSX.Element }) {
  const roving = createRoving({ orientation: () => "both", homeEnd: false });
  return (
    <div
      role="radiogroup"
      aria-labelledby={props.labelledBy}
      class="grid grid-cols-2 gap-3"
      onFocusIn={roving.onFocusIn}
      onKeyDown={(event) => {
        roving.onKeyDown(event);
        const { activeElement } = document;
        if (event.defaultPrevented && activeElement instanceof HTMLElement) activeElement.click();
      }}
    >
      <Cards value={roving}>{props.children}</Cards>
    </div>
  );
}

function RadioCard(props: {
  checked: boolean;
  disabled?: boolean;
  class: string;
  onPick: () => void;
  children: JSX.Element;
}) {
  const { attach, tabIndex } = useContext(Cards).register({
    active: () => props.checked,
    disabled: () => props.disabled === true,
  });
  return (
    <button
      type="button"
      role="radio"
      ref={attach}
      tabindex={tabIndex()}
      aria-checked={props.checked ? "true" : "false"}
      disabled={props.disabled}
      class={`${CARD} ${props.class} ${props.checked ? CARD_CHECKED : CARD_UNCHECKED}`}
      onClick={() => props.onPick()}
    >
      {props.children}
    </button>
  );
}

const VISIBILITIES = [
  { Value: "private", Label: "Private", Description: "Only invited people", Icon: Lock },
  { Value: "public", Label: "Public", Description: "Anyone on the web", Icon: Globe },
] as const;

export function PublishRepositoryDialog(props: {
  checkout: { EnvironmentId: string; Cwd: string };
  offered: OfferedSourceControlProviders | undefined;
  onClose: () => void;
}) {
  const publish = useProvider(PublishRepository, () => getDefaultPublishRepository(props.checkout));
  const dispatch = useDispatch();
  const state = useEntity(publish);
  const publishing = useInFlight([publishRepository], () => state());
  const findingHost = useInFlight(FindingPublishHost, () => state());
  onSettled(() => void dispatch(loadPublishProviders, publish, props.offered));

  const [step, setStep] = createSignal(0);
  const [typed, setTyped] = createSignal<string | null>(null);
  const [visibility, setVisibility] = createSignal<"private" | "public">("private");
  const [advanced, setAdvanced] = createSignal(false);
  const [remote, setRemote] = createSignal("origin");
  const [protocol, setProtocol] = createSignal<"ssh" | "https">("ssh");
  const [setupHint, setSetupHint] = createSignal<string | null>(null);
  const id = createUniqueId();
  let pathInput: HTMLInputElement | undefined;

  const option = () => publishOption(state());
  const published = () => state().Published;
  const shownStep = () => (published() === null ? step() : 2);
  const path = () => {
    const account = option()?.Account ?? null;
    return typed() ?? (account === null ? "" : `${account}/`);
  };
  const ready = () =>
    option()?.Ready === true && !findingHost() && !publishing() && isRepositoryPath(path());
  const submit = () => {
    if (!ready()) return;
    void dispatch(publishRepository, publish, {
      Provider: option()!.Kind,
      Repository: path().trim(),
      Visibility: visibility(),
      RemoteName: remote().trim() || "origin",
      Protocol: protocol(),
    });
  };

  return (
    <Dialog onClose={props.onClose}>
      <WizardPopup>
        <WizardHeader
          title="Publish repository"
          description="Pick where to host it, then point us at a repo to push to."
        >
          <WizardSteps
            steps={["Provider", "Repository", "Summary"]}
            currentStep={shownStep()}
            summaries={[
              providerLabel(published()?.Provider ?? option()?.Kind ?? ""),
              published()?.Repository ?? null,
              null,
            ]}
            showSummaries
            isStepDisabled={(index) => shownStep() === 2 || index === 2 || index > shownStep()}
            onStepChange={setStep}
          />
        </WizardHeader>

        <WizardPanel>
          <div class={shownStep() === 0 ? "space-y-2" : "hidden"}>
            <span id={`${id}-provider`} class={FIELD_LABEL}>
              Provider
            </span>
            <Show
              when={state().Options}
              fallback={
                <div role="status" class="flex items-center gap-2 text-xs text-muted-foreground">
                  <Spinner size="sm" aria-hidden="true" />
                  Checking providers...
                </div>
              }
            >
              {(options) => (
                <RadioCards labelledBy={`${id}-provider`}>
                  <For each={options()}>
                    {(entry) => (
                      <Show
                        when={entry.Ready}
                        fallback={
                          <div class={CARD_UNREADY}>
                            <SourceControlIcon
                              kind={entry.Kind}
                              class="size-5 shrink-0 text-muted-foreground"
                            />
                            <span class={CARD_TITLE}>{entry.Label}</span>
                            <Button
                              variant="warning-outline"
                              size="micro"
                              data-tip={entry.Hint}
                              onClick={() => setSetupHint(entry.Hint)}
                            >
                              Setup Required
                            </Button>
                          </div>
                        }
                      >
                        <RadioCard
                          class="py-3"
                          checked={state().Provider === entry.Kind}
                          onPick={() => {
                            if (state().Provider === entry.Kind) return;
                            setTyped(null);
                            void dispatch(choosePublishProvider, publish, entry);
                          }}
                        >
                          <SourceControlIcon kind={entry.Kind} class="size-5 shrink-0" />
                          <span class={CARD_TITLE}>{entry.Label}</span>
                        </RadioCard>
                      </Show>
                    )}
                  </For>
                </RadioCards>
              )}
            </Show>
            <Show when={setupHint()}>
              {(hint) => (
                <p role="status" class="text-xs text-muted-foreground wrap-anywhere">
                  {hint()}
                </p>
              )}
            </Show>
          </div>

          <div class={shownStep() === 1 ? "space-y-5" : "hidden"}>
            <div class="space-y-2">
              <label for={`${id}-path`} class={FIELD_LABEL}>
                Repository
              </label>
              <div class="flex items-stretch overflow-hidden rounded-md border border-input bg-background focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-ring">
                <span class="flex max-w-1/2 shrink-0 items-center gap-1.5 border-r border-input bg-muted/50 px-2.5 font-mono text-xs text-muted-foreground">
                  <SourceControlIcon kind={option()?.Kind} class="size-3.5 shrink-0" />
                  <Show when={state().Host}>
                    {(host) => (
                      <span class="truncate" data-tip={host()}>
                        {host()}/
                      </span>
                    )}
                  </Show>
                </span>
                <input
                  ref={(element) => {
                    pathInput = element;
                  }}
                  id={`${id}-path`}
                  value={path()}
                  onInput={(event) => setTyped(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
                    event.preventDefault();
                    submit();
                  }}
                  placeholder={option()?.PathPlaceholder}
                  disabled={publishing()}
                  autocapitalize="off"
                  autocomplete="off"
                  spellcheck="false"
                  class="w-full bg-transparent px-3 py-2 font-mono text-sm placeholder:text-muted-foreground/60 focus:outline-none"
                />
              </div>
            </div>

            <div class="space-y-2">
              <span id={`${id}-visibility`} class={FIELD_LABEL}>
                Visibility
              </span>
              <RadioCards labelledBy={`${id}-visibility`}>
                <For each={VISIBILITIES}>
                  {(entry) => (
                    <RadioCard
                      class="py-2.5"
                      checked={visibility() === entry.Value}
                      disabled={publishing()}
                      onPick={() => setVisibility(entry.Value)}
                    >
                      <entry.Icon
                        aria-hidden="true"
                        class="size-4 shrink-0 text-muted-foreground"
                      />
                      <span class="min-w-0 flex-1">
                        <span class="block text-sm font-medium text-foreground">{entry.Label}</span>
                        <span class="block text-xs text-muted-foreground">{entry.Description}</span>
                      </span>
                    </RadioCard>
                  )}
                </For>
              </RadioCards>
            </div>

            <div>
              <button
                type="button"
                onClick={() => setAdvanced((held) => !held)}
                aria-expanded={advanced() ? "true" : "false"}
                class="flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronDown
                  class={`size-3.5 transition-transform ${advanced() ? "" : "-rotate-90"}`}
                />
                Advanced
              </button>
              <Show when={advanced()}>
                <div class="mt-3 grid gap-3 sm:grid-cols-2">
                  <label class="space-y-1.5" for={`${id}-remote`}>
                    <span class={FIELD_LABEL}>Remote</span>
                    <Input
                      dir="ltr"
                      id={`${id}-remote`}
                      value={remote()}
                      onInput={(event) => setRemote(event.currentTarget.value)}
                      placeholder="origin"
                      disabled={publishing()}
                    />
                  </label>
                  <div class="space-y-1.5">
                    <span id={`${id}-protocol`} class={FIELD_LABEL}>
                      Protocol
                    </span>
                    <ToggleGroup
                      value={[protocol()]}
                      onValueChange={([next]) => {
                        if (next === "ssh" || next === "https") setProtocol(next);
                      }}
                      aria-labelledby={`${id}-protocol`}
                    >
                      <Toggle value="ssh" disabled={publishing()}>
                        SSH
                      </Toggle>
                      <Toggle value="https" disabled={publishing()}>
                        HTTPS
                      </Toggle>
                    </ToggleGroup>
                  </div>
                </div>
              </Show>
            </div>

            <Show when={publishing()}>
              <div
                role="status"
                aria-live="polite"
                class={`${MESSAGE} flex items-center gap-2 border-input bg-muted/40 text-muted-foreground dark:border-transparent dark:bg-white/[0.035]`}
              >
                <Spinner size="sm" aria-hidden="true" />
                Publishing repository to {option()?.Label}...
              </div>
            </Show>
            <Show when={!publishing() && state().Error}>
              {(error) => (
                <div
                  role="alert"
                  class={`${MESSAGE} border-destructive/40 bg-destructive/10 text-destructive`}
                >
                  <p class="font-medium">Publish failed</p>
                  <p class="mt-0.5 text-destructive/90 wrap-anywhere">{error()}</p>
                </div>
              )}
            </Show>
          </div>

          <Show when={published()}>
            {(result) => (
              <div class="space-y-4">
                <div class="flex flex-col items-center gap-2 py-1 text-center">
                  <span class="grid size-8 place-items-center rounded-full bg-success/15 text-success">
                    <Check class="size-4" aria-hidden="true" />
                  </span>
                  <h3 class="text-sm font-semibold text-foreground">
                    {result().Pushed ? "Repository published" : "Repository created"}
                  </h3>
                  <p class="max-w-xs text-xs text-pretty text-muted-foreground">
                    {result().Pushed
                      ? `${result().Branch} is now live on ${providerLabel(result().Provider)}.`
                      : `Remote "${result().RemoteName}" is set up. Make a commit and push it to share your code.`}
                  </p>
                </div>
                <div class="flex items-center gap-2 rounded-lg border border-input bg-muted/40 px-3 py-2 dark:border-transparent dark:bg-white/[0.035]">
                  <SourceControlIcon
                    kind={result().Provider}
                    class="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span class="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                    {result().Repository}
                  </span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  class="w-full"
                  onClick={() => window.open(result().Url, "_blank", "noopener")}
                >
                  Open on {providerLabel(result().Provider)}
                </Button>
              </div>
            )}
          </Show>
        </WizardPanel>

        <WizardFooter>
          <Show
            when={shownStep() !== 2}
            fallback={<Button onClick={() => props.onClose()}>Done</Button>}
          >
            <Button
              variant="outline"
              disabled={publishing()}
              onClick={() => (step() === 0 ? props.onClose() : setStep(0))}
            >
              {step() === 0 ? "Cancel" : "Back"}
            </Button>
            <Show
              when={step() === 0}
              fallback={
                <Button disabled={!ready()} onClick={submit}>
                  <Show when={publishing()} fallback="Publish">
                    <Spinner size="sm" aria-hidden="true" />
                    Publishing...
                  </Show>
                </Button>
              }
            >
              <Button
                disabled={option()?.Ready !== true}
                onClick={() => {
                  setStep(1);
                  flush();
                  pathInput?.focus();
                }}
              >
                Next
              </Button>
            </Show>
          </Show>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
