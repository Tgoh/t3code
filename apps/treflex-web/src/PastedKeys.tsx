// Follows apps/web/src/components/chat/PastedSecretChips.tsx.
import {
  pastedSecretNameProblem,
  secretRequestPrivacyNote,
} from "@t3tools/client-runtime/secret-request";
import { createMemo, createSignal, For, Show } from "solid-js";

import { ChevronDown, Eye, EyeOff, KeyRound, TriangleAlert } from "./icons";
import type { IPendingKey } from "./Infrastructure/pendingKeys";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { PopoverPopup } from "./ui/Popover";
import { Presence } from "./ui/Presence";

interface IPastedKeysProps {
  items: readonly IPendingKey[];
  savedNames: readonly string[];
  busy: boolean;
  onRemove: (id: number) => void;
  onPlain: (id: number) => void;
  onRename: (id: number, name: string) => void;
  onReplace: (id: number) => void;
  onLeave: () => void;
}

/** The keys that share a name with a saved one or with one before them. */
export function duplicateKeys(
  items: readonly IPendingKey[],
  savedNames: readonly string[],
): ReadonlySet<number> {
  const seen = new Set(savedNames);
  const duplicates = new Set<number>();
  for (const item of items) {
    if (seen.has(item.Name)) duplicates.add(item.Id);
    seen.add(item.Name);
  }
  return duplicates;
}

export function PastedKeyChips(props: IPastedKeysProps) {
  const [open, setOpen] = createSignal<{ Item: IPendingKey; Chip: HTMLElement } | null>(null);
  const duplicates = () => duplicateKeys(props.items, props.savedNames);
  const opened = () => {
    const held = open();
    return props.items.some((key) => key.Id === held?.Item.Id) ? held : null;
  };
  return (
    <>
      <ul class="m-0 flex list-none flex-wrap gap-1.5 px-3 pt-0 pb-2" aria-label="Pasted keys">
        <For each={props.items} keyed={(item) => item.Id}>
          {(item) => (
            <li class="flex min-w-0">
              <Button
                size="xs"
                variant={duplicates().has(item().Id) ? "warning-outline" : "outline"}
                disabled={props.busy}
                aria-haspopup="dialog"
                aria-expanded={opened()?.Item.Id === item().Id ? "true" : "false"}
                onClick={(event) => {
                  const chip = event.currentTarget;
                  const key = item();
                  setOpen((held) => (held?.Item.Id === key.Id ? null : { Item: key, Chip: chip }));
                }}
              >
                <Show
                  when={duplicates().has(item().Id)}
                  fallback={<KeyRound aria-hidden="true" class="text-warning-foreground" />}
                >
                  <TriangleAlert aria-hidden="true" class="text-warning-foreground" />
                </Show>
                <span dir="auto" class="max-w-[min(55vw,14rem)] truncate">
                  {item().Name}
                </span>
                <ChevronDown aria-hidden="true" />
              </Button>
            </li>
          )}
        </For>
      </ul>
      <Presence when={opened()} keyed>
        {(held) => {
          // The popover outlives its key while it fades out.
          const item = createMemo<IPendingKey>(
            (last) => props.items.find((key) => key.Id === held().Item.Id) ?? last ?? held().Item,
          );
          return (
            <PopoverPopup
              anchor={held().Chip}
              side="top"
              align="start"
              width="md"
              padding="compact"
              label={item().Name}
              onClose={() => {
                setOpen(null);
                props.onLeave();
              }}
            >
              <KeyDetails
                item={item()}
                duplicate={duplicates().has(item().Id)}
                taken={[...props.savedNames, ...props.items.map((key) => key.Name)]}
                busy={props.busy}
                onRemove={props.onRemove}
                onPlain={props.onPlain}
                onRename={props.onRename}
                onReplace={props.onReplace}
              />
            </PopoverPopup>
          );
        }}
      </Presence>
    </>
  );
}

function KeyDetails(
  props: Pick<IPastedKeysProps, "busy" | "onRemove" | "onPlain" | "onRename" | "onReplace"> & {
    item: IPendingKey;
    duplicate: boolean;
    taken: readonly string[];
  },
) {
  const [revealed, setRevealed] = createSignal(false);
  const [confirming, setConfirming] = createSignal(false);
  const [name, setName] = createSignal(() => props.item.Name);
  const trimmed = () => name().trim();
  const canRename = () =>
    trimmed() !== props.item.Name && pastedSecretNameProblem(trimmed(), props.taken) === null;
  return (
    <Show
      when={!confirming()}
      fallback={
        <div class="flex flex-col gap-2 text-xs">
          <p class="m-0">The full key will appear in your draft and chat history if you send it.</p>
          <div class="flex flex-wrap justify-end gap-1">
            <Button variant="ghost" size="xs" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="xs"
              disabled={props.busy}
              onClick={() => props.onPlain(props.item.Id)}
            >
              Paste as is
            </Button>
          </div>
        </div>
      }
    >
      <div class="flex flex-col gap-2 text-xs">
        <div class="flex items-center gap-1">
          <Input
            size="compact"
            font="mono"
            aria-label="Key name"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            value={name()}
            disabled={props.busy}
            onInput={(event) => setName(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              if (canRename()) props.onRename(props.item.Id, trimmed());
            }}
          />
          <Show when={trimmed() !== props.item.Name}>
            <Button
              size="xs"
              disabled={!canRename() || props.busy}
              onClick={() => props.onRename(props.item.Id, trimmed())}
            >
              Rename
            </Button>
          </Show>
        </div>
        <div class="flex items-center justify-between gap-2">
          <code class="break-all">
            {revealed() ? props.item.Value : `•••• •••• ${props.item.Value.slice(-4)}`}
          </code>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Show ${props.item.Name}`}
            aria-pressed={revealed() ? "true" : "false"}
            onClick={() => setRevealed((shown) => !shown)}
          >
            <Show when={revealed()} fallback={<Eye aria-hidden="true" />}>
              <EyeOff aria-hidden="true" />
            </Show>
          </Button>
        </div>
        <Show when={props.duplicate}>
          <div class="flex flex-wrap items-center justify-between gap-1 text-warning-foreground">
            Duplicate key name
            <Button
              size="xs"
              variant="warning-outline"
              disabled={props.busy}
              onClick={() => props.onReplace(props.item.Id)}
            >
              Replace existing
            </Button>
          </div>
        </Show>
        <p class="m-0 text-muted-foreground">{secretRequestPrivacyNote({ delivery: "file" })}</p>
        <div class="flex flex-wrap justify-between gap-1">
          <Button
            size="xs"
            variant="ghost-destructive"
            disabled={props.busy}
            onClick={() => props.onRemove(props.item.Id)}
          >
            Remove
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={props.busy}
            onClick={() => setConfirming(true)}
          >
            Paste as is
          </Button>
        </div>
      </div>
    </Show>
  );
}
