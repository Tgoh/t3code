import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { useInFlight, useDispatch, useEntity, useProvider } from "treflex-solid";

import { copyText } from "./clipboard";
import Environment from "./Environment";
import { CircleArrowUp, CircleCheck, Copy, Download, TriangleAlert, X } from "./icons";
import {
  cardUpdate,
  type IPillTone,
  type IProviderUpdatePill,
  type IWireProvider,
  latestCheckedAt,
  oneClickUpdates,
  providerUpdatePill,
  updateProvidersSummary,
} from "./providerUpdates";
import { UpdatingProviders, updateAllProviders, updateProvider } from "./Settings";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/AlertDialog";
import { Button } from "./ui/Button";
import { Presence } from "./ui/Presence";
import { SidebarMenuItem } from "./ui/Sidebar";
import { Spinner } from "./ui/Spinner";
import { toastManager } from "./ui/toastStore";

function useProviders() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  return () => environmentState().Replica.Config?.providers ?? [];
}

// Follows SidebarProviderUpdatePill in apps/web/src/components/sidebar/SidebarProviderUpdatePill.tsx.
const PILL_TONES: Record<IPillTone, string> = {
  loading:
    "bg-sidebar-control-surface text-sidebar-foreground has-[[data-pill-main]:hover]:bg-sidebar-row-hover",
  success:
    "bg-sidebar-control-surface text-sidebar-foreground has-[[data-pill-main]:hover]:bg-sidebar-row-hover",
  warning: "bg-warning/12 text-warning has-[[data-pill-main]:hover]:bg-warning/18",
  error: "bg-destructive/12 text-destructive has-[[data-pill-main]:hover]:bg-destructive/18",
};

const PILL_PROGRESS: Record<IPillTone, string> = {
  loading: "",
  success: "bg-foreground/8",
  warning: "bg-warning/14",
  error: "bg-destructive/14",
};

/** The sidebar footer's line for a provider update running or just finished. */
export function ProviderUpdatePill(props: { onOpen: () => void }) {
  const providers = useProviders();
  const [dismissed, setDismissed] = createSignal<ReadonlySet<string>>(new Set());
  // Results that finished before this client first saw the providers are old news.
  const visibleAfter = createMemo<string | undefined>(
    (held) => held ?? latestCheckedAt(providers()),
  );
  const pill = createMemo(() => providerUpdatePill(providers(), visibleAfter(), dismissed()));
  const dismiss = (held: IProviderUpdatePill) =>
    setDismissed((keys) => new Set([...keys, ...held.DismissKeys]));
  createEffect(pill, (held) => {
    if (held?.DismissAfterMs == null) return;
    const timer = window.setTimeout(() => dismiss(held), held.DismissAfterMs);
    return () => window.clearTimeout(timer);
  });
  return (
    <Show when={pill()} keyed>
      {(held) => (
        <div
          class={`relative flex min-h-7 w-full shrink-0 items-center overflow-hidden rounded-lg text-2xs leading-4 font-medium ${PILL_TONES[held.Tone]}`}
        >
          <Show when={held.DismissAfterMs}>
            {(ms) => (
              <div
                aria-hidden="true"
                class={`pointer-events-none absolute inset-y-0 left-0 w-full origin-left scale-x-0 border-r border-current/15 transition-transform ease-linear starting:scale-x-100 ${PILL_PROGRESS[held.Tone]}`}
                style={{ "transition-duration": `${ms()}ms` }}
              />
            )}
          </Show>
          <button
            type="button"
            data-pill-main
            aria-label={held.Description}
            data-tip={held.Description}
            class="relative z-[1] flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent px-2 py-1.5 text-left text-inherit"
            onClick={() => props.onOpen()}
          >
            <PillIcon tone={held.Tone} />
            <span class="min-w-0 wrap-break-word">{held.Title}</span>
          </button>
          <Show when={held.Dismissible}>
            <button
              type="button"
              aria-label="Dismiss provider update notice"
              data-tip="Dismiss until provider status changes"
              class="relative z-[1] mr-1 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-inherit opacity-70 outline-none hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => dismiss(held)}
            >
              <X class="size-3.5 shrink-0" />
            </button>
          </Show>
        </div>
      )}
    </Show>
  );
}

function PillIcon(props: { tone: IPillTone }) {
  return (
    <>
      <Show when={props.tone === "loading"}>
        <Spinner size="sm" class="shrink-0" />
      </Show>
      <Show when={props.tone === "success"}>
        <CircleCheck class="size-3.5 shrink-0" />
      </Show>
      <Show when={props.tone === "error"}>
        <TriangleAlert class="size-3.5 shrink-0" />
      </Show>
      <Show when={props.tone === "warning"}>
        <Download class="size-3.5 shrink-0" />
      </Show>
    </>
  );
}

// Follows SidebarUpdatePill and UpdateEverythingDialog in apps/web/src/components/sidebar, which
// on the web offer only the server's and providers' updates.
/** The sidebar's update button, shown while providers have a one-click update. */
export function UpdateProvidersButton() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const providers = useProviders();
  const targets = createMemo(() => oneClickUpdates(providers()));
  const running = useInFlight(updateAllProviders, () => environmentState());
  const [confirming, setConfirming] = createSignal(false);
  const summary = () => updateProvidersSummary(targets().length);
  return (
    <Show when={targets().length > 0 || running()}>
      <SidebarMenuItem class="ml-auto shrink-0">
        <button
          type="button"
          aria-label={running() ? "Updating providers" : summary()}
          data-tip={running() ? "Updating providers" : summary()}
          aria-disabled={running() ? "true" : undefined}
          class="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border-0 bg-sidebar-control-surface text-sidebar-foreground ring-ring outline-hidden transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset aria-disabled:cursor-not-allowed"
          onClick={() => {
            if (!running()) setConfirming(true);
          }}
        >
          <Show when={running()} fallback={<CircleArrowUp class="size-4" />}>
            <Spinner size="md" />
          </Show>
        </button>
        <Presence when={confirming()}>
          {() => (
            <UpdateProvidersDialog
              onConfirm={() => {
                setConfirming(false);
                void dispatch(updateAllProviders, environment);
              }}
              onClose={() => setConfirming(false)}
            />
          )}
        </Presence>
      </SidebarMenuItem>
    </Show>
  );
}

function UpdateProvidersDialog(props: { onConfirm: () => void; onClose: () => void }) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const providers = useProviders();
  const targets = createMemo(() => oneClickUpdates(providers()));
  const count = () => targets().length;
  return (
    <AlertDialog onClose={props.onClose}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Update 1 machine?</AlertDialogTitle>
          <AlertDialogDescription>
            {count()} provider update{count() === 1 ? "" : "s"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div class="px-6 pb-4">
          <div
            role="table"
            class="grid grid-cols-[minmax(4rem,max-content)_minmax(min-content,1fr)] gap-x-4 text-sm"
          >
            <div
              role="row"
              class="col-span-full grid grid-cols-subgrid border-b pb-1.5 text-xs text-muted-foreground"
            >
              <span role="columnheader">Machine</span>
              <span role="columnheader">Providers</span>
            </div>
            <div role="row" class="col-span-full grid grid-cols-subgrid py-1.5">
              <span role="cell" class="max-w-32 min-w-0 truncate">
                {environmentState().Label || "This machine"}
              </span>
              <span role="cell">
                <For each={targets()}>
                  {(target, index) => (
                    <>
                      <span class="whitespace-nowrap">{target.Name}</span>
                      {index() < count() - 1 ? ", " : null}
                    </>
                  )}
                </For>
              </span>
            </div>
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogClose variant="outline">Cancel</AlertDialogClose>
          <Button disabled={count() === 0} onClick={() => props.onConfirm()}>
            Update
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

// Follows ProviderUpdatesAction in apps/web/src/components/ProviderUpdatesAction.tsx.
/** Settings > Providers' Update all, shown while providers have a one-click update. */
export function UpdateAllProvidersButton() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const providers = useProviders();
  const targets = createMemo(() => oneClickUpdates(providers()));
  const running = useInFlight(updateAllProviders, () => environmentState());
  const busy = useInFlight(UpdatingProviders, () => environmentState());
  const tip = () =>
    `${environmentState().Label || "This machine"}: ${targets()
      .map((target) => target.Name)
      .join(", ")}`;
  return (
    <Show when={targets().length > 0 || running()}>
      <Button
        size="xs"
        variant="ghost-muted"
        disabled={busy()}
        data-tip={tip()}
        onClick={() => void dispatch(updateAllProviders, environment)}
      >
        {running() ? "Updating…" : "Update all"}
      </Button>
    </Show>
  );
}

/** The advisory mark beside a provider's version in the Settings list. */
export function ProviderAdvisoryMark(props: { provider: IWireProvider }) {
  const update = () => cardUpdate(props.provider, false);
  return (
    <Show
      when={update().Progress === null}
      fallback={<Spinner size="sm" tone="muted" class="shrink-0 self-center" />}
    >
      <Show when={update().Advisory}>
        {(advisory) => (
          <span class="inline-flex shrink-0 self-center" data-tip={advisory().Title}>
            <Show
              when={advisory().Warning}
              fallback={<CircleArrowUp class="size-3.5 text-muted-foreground" />}
            >
              <TriangleAlert class="size-3.5 text-warning" />
            </Show>
          </span>
        )}
      </Show>
    </Show>
  );
}

const detailText = "m-0 text-[0.75rem] leading-[1.45] [overflow-wrap:anywhere]";

// Follows the version advisory popover in apps/web/src/components/settings/ProviderInstanceCard.tsx.
/** The selected provider's version, with its update and the command to run it by hand. */
export function ProviderVersionDetail(props: { provider: IWireProvider; name: string }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const [starting, setStarting] = createSignal(false);
  const sending = useInFlight(updateProvider, () => environmentState());
  const busy = useInFlight(UpdatingProviders, () => environmentState());
  const update = () => cardUpdate(props.provider, starting() && sending());
  const copyCommand = (command: string) =>
    void copyText(command).then((copied) =>
      toastManager.add(
        copied
          ? {
              type: "success",
              title: `${props.name} update command copied`,
              description: "Run it in a terminal when you are ready to update.",
            }
          : {
              type: "error",
              title: `Could not copy ${props.name} update command`,
              description: "The browser refused the copy.",
            },
      ),
    );
  return (
    <div class="flex flex-col gap-2">
      <Show when={update().Advisory}>
        {(advisory) => (
          <div class="flex flex-col gap-0.5">
            <p class="m-0 text-[0.8125rem] font-semibold text-foreground">{advisory().Title}</p>
            <p
              class={`${detailText} ${advisory().Strong ? "text-warning" : "text-muted-foreground"}`}
            >
              {advisory().Detail}
            </p>
          </div>
        )}
      </Show>
      <Show when={update().Action}>
        {(action) => (
          <Button
            size="xs"
            variant="outline"
            class="self-start"
            disabled={busy() || update().Progress !== null}
            onClick={() => {
              setStarting(true);
              void dispatch(
                updateProvider,
                environment,
                props.provider.instanceId,
                action().TargetVersion,
              ).finally(() => setStarting(false));
            }}
          >
            <Show when={update().Progress !== null} fallback={<Download />}>
              <Spinner />
            </Show>
            {update().Progress !== null ? "Updating" : action().Label}
          </Button>
        )}
      </Show>
      <Show when={update().Progress ?? update().Problem}>
        {(line) => (
          <p
            aria-live="polite"
            class={`${detailText} ${update().Problem !== null ? "text-warning" : "text-muted-foreground"}`}
          >
            {line()}
          </p>
        )}
      </Show>
      <Show when={update().RestartNotice}>
        {(notice) => (
          <p aria-live="polite" class={detailText}>
            {notice()}
          </p>
        )}
      </Show>
      <Show when={update().Advisory?.UpdateCommand}>
        {(command) => (
          <>
            <Show when={update().Action}>
              <div class="flex items-center gap-2 text-3xs font-medium tracking-wider text-muted-foreground uppercase">
                <span aria-hidden="true" class="h-px flex-1 bg-border" />
                or, update manually using
                <span aria-hidden="true" class="h-px flex-1 bg-border" />
              </div>
            </Show>
            <div class="flex max-w-xl min-w-0 items-center gap-1 rounded-md border border-border/70 bg-muted/40 py-0.5 pr-0.5 pl-2">
              <code class="min-w-0 flex-1 truncate font-mono text-2xs text-foreground">
                {command()}
              </code>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                class="shrink-0"
                aria-label="Copy update command"
                data-tip="Copy command"
                onClick={() => copyCommand(command())}
              >
                <Copy class="size-3" />
              </Button>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
