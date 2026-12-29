import { createSignal, createUniqueId } from "solid-js";
import { useDispatch, useEntity, useInFlight, useProvider, useResource } from "treflex-solid";

import ProviderSetup, {
  answerSignIn,
  completeSignIn,
  type ISetupCommand,
  runSetup,
} from "./ProviderSetup";
import { RedactedText } from "./RedactedText";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";

export const SETUP_FORM = "grid gap-2 pt-1 pb-3.5 text-[0.8125rem]";

/** The nearest provider setup: what the server says of it, and a way to run its commands. */
export function useSetup() {
  const setup = useProvider(ProviderSetup);
  const setupState = useEntity(setup);
  const dispatch = useDispatch();
  const signIn = useResource(() => setupState(), "Setup/SignIn");
  const install = useResource(() => setupState(), "Setup/Install");
  const running = useInFlight(runSetup, () => setupState());
  const answering = useInFlight(answerSignIn, () => setupState());
  const completing = useInFlight(completeSignIn, () => setupState());
  return {
    setup,
    setupState,
    auth: () => signIn.value()?.State ?? null,
    install: () => install.value()?.State ?? null,
    /** Why the server's state can't be read, or null while it can. */
    broken: () => signIn.value()?.Error ?? install.value()?.Error ?? null,
    pending: () => running() || answering() || completing(),
    run: (command: ISetupCommand) => void dispatch(runSetup, setup, command),
  };
}

export function SignedInAs(props: { email: string }) {
  return (
    <span class="inline-flex max-w-full min-w-0 items-center gap-1">
      Signed in as
      <RedactedText
        value={props.email}
        label="Toggle account email visibility"
        revealTip="Click to reveal email"
        hideTip="Click to hide email"
      />
    </span>
  );
}

/** The code or address a sign-in ends on, which the user pastes back. */
export function CallbackForm(props: {
  label: string;
  /** Hidden as it's pasted, and not checked for being an address. */
  secret: boolean;
  disabled: boolean;
  submit: string;
  /** Answers whether the provider took it. */
  onSubmit: (callback: string) => Promise<boolean>;
}) {
  const id = createUniqueId();
  const [callback, setCallback] = createSignal("");
  return (
    <form
      class={SETUP_FORM}
      onSubmit={(event) => {
        event.preventDefault();
        const pasted = callback().trim();
        if (pasted === "") return;
        void props.onSubmit(pasted).then((taken) => {
          if (taken) setCallback("");
        });
      }}
    >
      <label for={id}>{props.label}</label>
      <div class="flex min-w-0 gap-2">
        <Input
          id={id}
          size="sm"
          class="flex-1"
          type={props.secret ? "password" : "url"}
          autocomplete="off"
          maxlength={16_384}
          value={callback()}
          disabled={props.disabled}
          onInput={(event) => setCallback(event.currentTarget.value)}
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={props.disabled || callback().trim() === ""}
        >
          {props.submit}
        </Button>
      </div>
    </form>
  );
}
