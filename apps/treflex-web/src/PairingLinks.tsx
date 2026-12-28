// Follows PairingLinkListRow and AuthorizedClientsHeaderAction in
// apps/web/src/components/settings/AuthorizedClientsSettings.tsx, whose names and text these follow.
import {
  AuthAccessWriteScope,
  AuthDiagnosticsReadScope,
  type AuthEnvironmentScope,
  AuthFilesystemReadScope,
  type AuthGrantScope,
  AuthOrchestrationReadScope,
  AuthRelayConfigureScope,
  AuthStandardClientScopes,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
} from "@t3tools/contracts";
import { AUTH_SCOPE_OPTIONS } from "@t3tools/shared/authScopeOptions";
import { mSource } from "gt-i18n";
import { createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

import AccessPage, { changeAccess, createPairingLink } from "./AccessPage";
import { expiresIn, pairingUrl, scopeCount, togglePairingScope } from "./accessRows";
import { useTick } from "./AgentElapsed";
import { copyText } from "./clipboard";
import { Check, QrCode as QrCodeIcon } from "./icons";
import type { ICreatedLink, IPairingLink } from "./Infrastructure/access";
import { dateTimeTimestamp, type ITimestampFormat } from "./timestamps";
import { Button } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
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
import { QrCode } from "./ui/QrCode";
import { hoverCard } from "./ui/Tooltip";

export const ITEM_ROW = "px-4 py-3";
export const ITEM_ROW_INNER = "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between";
export const ITEM_ROW_ACTIONS = "flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end";

const COPIED_MS = 2_000;

export function StatusDot(props: { label: string; class: string }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      data-tip={props.label}
      class="relative flex size-3 shrink-0 cursor-help items-center justify-center rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span class={`relative inline-flex size-2 rounded-full ${props.class}`} />
    </button>
  );
}

function ScopeCard(props: { scopes: readonly AuthEnvironmentScope[] }) {
  return (
    <>
      <p class="mt-0 mb-1 font-medium">Granted scopes</p>
      <div class="flex flex-col gap-0.5">
        <For each={props.scopes}>
          {(scope) => <code class="font-mono text-foreground/85">{scope}</code>}
        </For>
      </div>
    </>
  );
}

export function ScopeSummary(props: { scopes: readonly AuthEnvironmentScope[]; label: string }) {
  const count = () => scopeCount(props.scopes.length);
  return (
    <button
      type="button"
      ref={hoverCard(ScopeCard, props)}
      data-tip=""
      data-tip-variant="default"
      aria-label={`${props.label}: ${count()}. ${props.scopes.join(", ")}`}
      class="cursor-help underline decoration-border underline-offset-2 hover:text-foreground focus-visible:text-foreground focus-visible:outline-hidden"
    >
      {count()}
    </button>
  );
}

function CopySecretButton(props: { value: string; label: string; variant: "ghost" | "outline" }) {
  const [outcome, setOutcome] = createSignal<"copied" | "failed" | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  const copy = async () => {
    setOutcome((await copyText(props.value)) ? "copied" : "failed");
    clearTimeout(timer);
    timer = setTimeout(() => setOutcome(null), COPIED_MS);
  };
  return (
    <Button size="xs" variant={props.variant} class="shrink-0" onClick={() => void copy()}>
      <Show when={outcome() === "copied"}>
        <Check aria-hidden="true" />
      </Show>
      {outcome() === "copied" ? "Copied" : outcome() === "failed" ? "Couldn't copy" : props.label}
    </Button>
  );
}

export function PairingLinkRow(props: {
  link: IPairingLink;
  /** Known only for a link this view made. */
  credential: string | undefined;
  shareOpen: boolean;
  canRevoke: boolean;
  format: ITimestampFormat;
}) {
  const page = useProvider(AccessPage);
  const pageState = useEntity(page);
  const dispatch = useDispatch();
  const now = useTick(() => true);
  const panelId = createUniqueId();
  const [toggled, setToggled] = createSignal<boolean | null>(null);
  const sharing = () => toggled() ?? props.shareOpen;
  const url = () =>
    props.credential === undefined ? null : pairingUrl(props.credential, location.href);
  const revoking = () => pageState().Changing.includes(props.link.Id);
  return (
    <Show when={Date.parse(props.link.ExpiresAt) > now()}>
      <div class={ITEM_ROW}>
        <div class={ITEM_ROW_INNER}>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex min-h-5 items-center gap-1.5">
              <StatusDot
                label={`Link created at ${dateTimeTimestamp(props.link.CreatedAt, props.format)}`}
                class="bg-warning"
              />
              <h3 data-broadcast-private class="text-sm font-medium text-foreground">
                {props.link.Label ?? "Pairing link"}
              </h3>
            </div>
            <p class="text-xs text-muted-foreground">
              <span data-tip={dateTimeTimestamp(props.link.ExpiresAt, props.format)}>
                {expiresIn(props.link.ExpiresAt, now())}
              </span>
              <span aria-hidden="true"> · </span>
              <ScopeSummary scopes={props.link.Scopes} label="Pairing link scopes" />
            </p>
            <Show when={url() === null}>
              <p class="text-2xs text-muted-foreground/70">
                {props.credential === undefined
                  ? "Create a new link to share from this client."
                  : "Copy the token and pair from another client using this backend's reachable host."}
              </p>
            </Show>
          </div>
          <div class={ITEM_ROW_ACTIONS}>
            <Show
              when={url() !== null}
              fallback={
                <Show when={props.credential}>
                  {(code) => (
                    <CopySecretButton value={code()} label="Copy code" variant="outline" />
                  )}
                </Show>
              }
            >
              <Button
                size="xs"
                variant="outline"
                aria-expanded={sharing() ? "true" : "false"}
                aria-controls={panelId}
                onClick={() => setToggled(!sharing())}
              >
                <QrCodeIcon aria-hidden="true" />
                Share
              </Button>
            </Show>
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={!props.canRevoke || revoking()}
              onClick={() => void dispatch(changeAccess, page, "revoke-link", props.link.Id)}
            >
              {revoking() ? "Revoking…" : "Revoke"}
            </Button>
          </div>
        </div>
        <Show when={sharing() && url()}>
          {(shared) => (
            <div
              id={panelId}
              class="mt-3 flex flex-col gap-4 border-t border-border/50 pt-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div class="min-w-0 flex-1 space-y-3">
                <div class="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5">
                  <code
                    data-broadcast-private
                    class="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground select-text"
                  >
                    {shared()}
                  </code>
                  <CopySecretButton value={shared()} label="Copy link" variant="ghost" />
                </div>
                <CopySecretButton
                  value={props.credential ?? ""}
                  label="Copy code only"
                  variant="ghost"
                />
              </div>
              <div class="w-fit shrink-0 self-center rounded-xl bg-white p-3 sm:self-start">
                <QrCode
                  value={shared()}
                  size={168}
                  title="Pairing link. Scan to open on another device"
                />
              </div>
            </div>
          )}
        </Show>
      </div>
    </Show>
  );
}

const READ_ONLY: readonly AuthGrantScope[] = [
  AuthOrchestrationReadScope,
  AuthFilesystemReadScope,
  AuthDiagnosticsReadScope,
  AuthTerminalReadScope,
];

const WARNING = "block text-xs text-warning";

/** Asks for a link's label and permissions, limited to what this session may pass on. */
export function CreateLinkDialog(props: {
  delegatable: readonly AuthEnvironmentScope[];
  onClose: () => void;
  onCreated: (link: ICreatedLink) => void;
}) {
  const page = useProvider(AccessPage);
  const dispatch = useDispatch();
  const [label, setLabel] = createSignal("");
  const [scopes, setScopes] = createSignal<readonly AuthGrantScope[]>(AuthStandardClientScopes);
  const [creating, setCreating] = createSignal(false);
  const [failure, setFailure] = createSignal<string | null>(null);
  let closed = false;
  onCleanup(() => {
    closed = true;
  });
  const offered = () => AUTH_SCOPE_OPTIONS.filter(({ scope }) => props.delegatable.includes(scope));
  const selected = () => scopes().filter((scope) => props.delegatable.includes(scope));
  const create = async () => {
    if (creating() || selected().length === 0) return;
    setCreating(true);
    setFailure(null);
    const answer = await dispatch(createPairingLink, page, label().trim(), selected());
    if (answer?.Data) props.onCreated(answer.Data);
    if (closed) return;
    setCreating(false);
    if (answer?.Data) props.onClose();
    else setFailure(answer?.Error ?? "Failed to create pairing URL.");
  };
  return (
    <Dialog onClose={props.onClose}>
      <DialogPopup class="max-w-md" initialFocus={focusInput}>
        <DialogHeader>
          <DialogTitle>Create pairing link</DialogTitle>
          <DialogDescription>
            Generate a one-time link that another device can use to pair with this backend as an
            authorized client.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel class="space-y-5">
          <label class="block">
            <span class="mb-1.5 block text-xs font-medium text-foreground">
              Client label (optional)
            </span>
            <Input
              data-broadcast-field
              value={label()}
              placeholder="e.g. Living room iPad"
              disabled={creating()}
              onInput={(event) => setLabel(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.isComposing) return;
                event.preventDefault();
                void create();
              }}
            />
          </label>
          <section class="space-y-3">
            <div class="flex items-center justify-between gap-3">
              <div>
                <h3 class="text-xs font-medium text-foreground">Permissions</h3>
                <p class="text-xs text-muted-foreground">Limit what the paired client can do.</p>
              </div>
              <div class="flex gap-1">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={creating()}
                  onClick={() => setScopes(READ_ONLY)}
                >
                  Read only
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={creating()}
                  onClick={() => setScopes(AuthStandardClientScopes)}
                >
                  Standard
                </Button>
              </div>
            </div>
            <div class="divide-y divide-border/60 rounded-lg border border-input bg-muted/25">
              <For each={offered()}>
                {({ scope, title, description }) => (
                  <label class="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40">
                    <Checkbox
                      class="mt-0.5"
                      checked={scopes().includes(scope)}
                      disabled={creating()}
                      onCheckedChange={(checked) =>
                        setScopes(togglePairingScope(scopes(), scope, checked))
                      }
                    />
                    <span class="min-w-0">
                      <span class="block text-xs font-medium text-foreground">
                        {mSource(title)}
                      </span>
                      <span class="block text-xs leading-snug text-muted-foreground">
                        {mSource(description)}
                      </span>
                      <Show when={scope === AuthTerminalOperateScope && selected().includes(scope)}>
                        <span class={WARNING}>
                          Terminal commands can read or change files within the server account’s
                          permissions.
                        </span>
                      </Show>
                      <Show when={scope === AuthRelayConfigureScope && selected().includes(scope)}>
                        <span class={WARNING}>
                          This client can change who can issue pairing credentials.
                        </span>
                      </Show>
                    </span>
                  </label>
                )}
              </For>
            </div>
            <Show when={selected().length === 0}>
              <p class="text-xs text-destructive">Select at least one permission.</p>
            </Show>
            <Show when={selected().includes(AuthAccessWriteScope)}>
              <p class="text-xs text-warning">
                This client can create or revoke access for other devices.
              </p>
            </Show>
          </section>
          <Show when={failure()}>
            {(text) => (
              <p role="alert" class="text-xs text-destructive">
                Could not create pairing URL. {text()}
              </p>
            )}
          </Show>
        </DialogPanel>
        <DialogFooter variant="bare">
          <DialogClose variant="outline" disabled={creating()}>
            Cancel
          </DialogClose>
          <Button disabled={creating() || selected().length === 0} onClick={() => void create()}>
            {creating() ? "Creating…" : "Create link"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
