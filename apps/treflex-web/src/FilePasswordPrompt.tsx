import { createUniqueId, onSettled, untrack } from "solid-js";

import { Button } from "./ui/Button";
import { Input } from "./ui/Input";

// Follows apps/web/src/components/files/FilePasswordPrompt.tsx.

export function FilePasswordPrompt(props: {
  incorrect: boolean;
  onSubmit: (password: string) => void;
}) {
  const status = createUniqueId();
  let field!: HTMLInputElement;
  onSettled(() => {
    if (untrack(() => props.incorrect)) field.focus({ preventScroll: true });
  });
  return (
    <form
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const password = field.value;
        event.currentTarget.reset();
        if (password !== "") props.onSubmit(password);
      }}
    >
      <p id={status} role={props.incorrect ? "alert" : "status"} class="text-sm">
        {props.incorrect ? "Incorrect password. Try again." : "This file requires a password."}
      </p>
      <div class="flex w-full max-w-xs gap-2">
        <div class="min-w-0 flex-1">
          <Input
            ref={(element: HTMLInputElement) => (field = element)}
            type="password"
            aria-label="File password"
            aria-describedby={status}
            autocomplete="off"
            required
          />
        </div>
        <Button type="submit">Unlock</Button>
      </div>
    </form>
  );
}
