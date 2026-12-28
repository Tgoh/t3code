// Follows PullRequestSearchInput in
// apps/web/src/components/pullRequest/PullRequestListFilters.tsx, which the Issues page shares.
import { createSignal, Show } from "solid-js";

import { Search } from "./icons";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./ui/InputGroup";
import { Spinner } from "./ui/Spinner";

/** A list page's search. It keeps what's typed while it has focus, as `value` can change under it. */
export function ListSearchField(props: {
  value: string;
  busy: boolean;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
  /** For Enter and a paste. True says it acted on the text rather than searched it, which empties the field. */
  onSubmit: (value: string) => boolean | void;
}) {
  const [draft, setDraft] = createSignal<string | null>(null);
  const submit = (field: HTMLInputElement) => {
    if (props.onSubmit(field.value) !== true) return;
    setDraft("");
    // A paste into an empty field leaves the signal at "", so setting it alone changes nothing.
    field.value = "";
  };
  return (
    <InputGroup class="min-w-0 flex-1 **:[input]:h-9 sm:**:[input]:h-8">
      <InputGroupAddon>
        <Show when={props.busy} fallback={<Search aria-hidden="true" />}>
          <Spinner aria-hidden="true" />
        </Show>
      </InputGroupAddon>
      <InputGroupInput
        // A native search field clears on an Escape that only ends an IME composition.
        type="text"
        role="searchbox"
        aria-label={props.label}
        placeholder={props.placeholder}
        value={draft() ?? props.value}
        onFocus={() => setDraft(props.value)}
        onBlur={() => setDraft(null)}
        onInput={(event) => {
          const field = event.currentTarget;
          setDraft(field.value);
          props.onChange(field.value);
          if ((event as InputEvent).inputType === "insertFromPaste") submit(field);
        }}
        onKeyDown={(event) => {
          const composing = event.isComposing || event.keyCode === 229;
          const field = event.currentTarget;
          if (event.key === "Enter" && !composing) submit(field);
          if (event.key !== "Escape" || event.defaultPrevented) return;
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (!composing && field.value === "") return;
          event.stopPropagation();
          if (composing) return;
          setDraft("");
          props.onChange("");
        }}
      />
    </InputGroup>
  );
}
