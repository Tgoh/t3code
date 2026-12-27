import {
  detectPastedSecret,
  pastedSecretNameProblem,
  secretRequestPrivacyNote,
} from "@t3tools/client-runtime/secret-request";
import { action, type OpenGenerator, open } from "treflex";
import { useDispatch, useEntity, useInFlight, useProvider } from "treflex-solid";
import { createSignal, createUniqueId, onCleanup, Show } from "solid-js";

import { storeSecretEffect } from "./Infrastructure/commandEffects";
import { SecretInput } from "./SecretInput";
import ThreadSession, { type IThreadSession } from "./ThreadSession";
import { Button } from "./ui/Button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/Dialog";
import { Input } from "./ui/Input";
import { Label } from "./ui/Label";

/** Answers with the file the server keeps the key in, or null if it couldn't. */
export const storeSecret = action(
  function* storeSecret(draft: IThreadSession, value: string): OpenGenerator<string | null> {
    return yield* open(
      storeSecretEffect({
        EnvironmentId: draft.EnvironmentId,
        ThreadId: draft.ThreadId,
        Value: value,
      }),
    );
  },
  { whileRunning: "ignore", redactArgs: true },
);

/**
 * Adds a key to the message by the file it's saved in. Follows AddSecretDialog in
 * apps/web/src/components/chat/AddSecretDialog.tsx, but stays open until the key is saved.
 */
export function AddSecretDialog(props: {
  takenNames: readonly string[];
  onAdd: (name: string, file: string) => void;
  onClose: () => void;
}) {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dispatch = useDispatch();
  const saving = useInFlight(storeSecret, () => sessionState());
  const id = createUniqueId();
  const [value, setValue] = createSignal("");
  const [name, setName] = createSignal("");
  const [nameEdited, setNameEdited] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  let closed = false;
  onCleanup(() => (closed = true));
  const problem = () =>
    name().trim() === "" ? null : pastedSecretNameProblem(name().trim(), props.takenNames);
  const canAdd = () =>
    value().trim() !== "" && name().trim() !== "" && problem() === null && !saving();
  const close = () => {
    closed = true;
    props.onClose();
  };
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!canAdd()) return;
    const typed = value().trim();
    const chosen = name().trim();
    setFailed(false);
    // A pasted `NAME=value` line saves only the key.
    const file = await dispatch(storeSecret, session, detectPastedSecret(typed)?.value ?? typed);
    if (closed) return;
    if (typeof file !== "string") {
      setFailed(true);
      return;
    }
    close();
    props.onAdd(chosen, file);
  };
  return (
    <Dialog onClose={close}>
      <DialogPopup size="md">
        <form class="flex min-h-0 flex-col" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>Add a secret</DialogTitle>
            <DialogDescription>{secretRequestPrivacyNote({ delivery: "file" })}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div class="grid gap-3">
              <div class="grid gap-1.5">
                <Label for={`${id}-value`}>Value</Label>
                <SecretInput
                  id={`${id}-value`}
                  placeholder="Paste the secret"
                  maxlength={4096}
                  value={value()}
                  onInput={(event) => {
                    const next = event.currentTarget.value;
                    setValue(next);
                    setFailed(false);
                    if (!nameEdited()) setName(detectPastedSecret(next)?.name ?? "");
                  }}
                />
              </div>
              <div class="grid gap-1.5">
                <Label for={`${id}-name`}>Name</Label>
                <Input
                  id={`${id}-name`}
                  font="mono"
                  placeholder="API_KEY"
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck="false"
                  value={name()}
                  onInput={(event) => {
                    setName(event.currentTarget.value);
                    setNameEdited(true);
                  }}
                />
                <Show when={problem() === "taken"}>
                  <p class="text-sm text-warning-foreground">
                    This message already has a key with that name.
                  </p>
                </Show>
                <Show when={problem() === "invalid"}>
                  <p class="text-sm text-muted-foreground">
                    Use letters, digits and underscores, starting with a letter or underscore.
                  </p>
                </Show>
              </div>
              <Show when={failed()}>
                <p role="alert" class="text-sm text-destructive">
                  Could not save the key. Try again.
                </p>
              </Show>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canAdd()}>
              {saving() ? "Saving…" : "Add to message"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
