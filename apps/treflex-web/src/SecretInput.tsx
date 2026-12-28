// Follows apps/web/src/components/settings/SecretInput.tsx.
import { omit, Show } from "solid-js";

import { DraftInput } from "./ui/DraftInput";
import { Input, type InputProps } from "./ui/Input";

// Masked with CSS, since browsers and password managers offer to save a type="password" key as the
// site's password.
const MASKED =
  "[&:has(input:not(:placeholder-shown))]:[-webkit-text-security:disc] [&:has(input:not(:placeholder-shown))]:[text-security:disc]";

/** `value` is only what's being typed: a stored secret is never shown, and `configured` says there is one. */
export function SecretInput(
  props: Omit<InputProps, "type" | "value"> & {
    configured?: boolean;
    value?: string;
    /** Commits on blur or Enter; without it the caller follows `onInput`. */
    onCommit?: (next: string) => void;
  },
) {
  const rest = omit(props, "configured", "value", "onCommit", "class", "placeholder", "onInput");
  const shared = () => ({
    type: "text",
    "data-broadcast-field": "",
    autocomplete: "off",
    spellcheck: "false" as const,
    autocapitalize: "off" as const,
    autocorrect: "off" as const,
    "data-1p-ignore": "true",
    "data-lpignore": "true",
    "data-bwignore": "true",
    class: [MASKED, props.class].filter(Boolean).join(" "),
    placeholder: props.configured
      ? "Stored secret, enter a new value to replace"
      : (props.placeholder ?? "Not set"),
  });
  return (
    <Show
      when={props.onCommit}
      fallback={<Input {...rest} {...shared()} value={props.value ?? ""} onInput={props.onInput} />}
    >
      <DraftInput
        {...rest}
        {...shared()}
        value=""
        onCommit={(next) => {
          if (next.trim() !== "") props.onCommit?.(next.trim());
        }}
      />
    </Show>
  );
}
