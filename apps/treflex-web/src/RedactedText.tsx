// Follows apps/web/src/components/settings/RedactedSensitiveText.tsx, and RedactedLogin in
// SourceControlAccountSettings.tsx.
import { createSignal, flush, Show } from "solid-js";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** Different letters in the text's shape, the same ones each time. */
export function redactedPlaceholder(value: string): string {
  let state = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    state ^= value.charCodeAt(index);
    state = Math.imul(state, 0x01000193);
  }
  const nextChar = () => {
    state = Math.imul(state ^ (state >>> 13), 0x85ebca6b);
    state = Math.imul(state ^ (state >>> 16), 0xc2b2ae35);
    return ALPHABET[Math.abs(state) % ALPHABET.length] ?? "x";
  };
  return Array.from(value, (char) => ("@.-_".includes(char) ? char : nextChar())).join("");
}

export function RedactedText(props: {
  value: string;
  label: string;
  revealTip: string;
  hideTip: string;
}) {
  const [visibility, setVisibility] = createSignal<"hidden" | "hiding" | "revealed">("hidden");
  const revealed = () => visibility() === "revealed";
  const toggle = (button: HTMLElement) => {
    if (!revealed()) {
      setVisibility("revealed");
      return;
    }
    setVisibility("hiding");
    flush();
    const finish = () => setVisibility((held) => (held === "hiding" ? "hidden" : held));
    const blur = button
      .getAnimations?.()
      .find(
        (animation) =>
          animation instanceof CSSTransition && animation.transitionProperty === "filter",
      );
    if (blur === undefined) finish();
    else void blur.finished.then(finish, finish);
  };
  return (
    <button
      type="button"
      class={`min-w-0 cursor-pointer rounded-sm font-mono text-2xs leading-normal text-muted-foreground transition hover:text-foreground ${revealed() ? "" : "blur-xs select-none"}`}
      aria-label={props.label}
      data-tip={revealed() ? props.hideTip : props.revealTip}
      onClick={(event) => toggle(event.currentTarget)}
    >
      {visibility() === "hidden" ? redactedPlaceholder(props.value) : props.value}
    </button>
  );
}

/** A login that its panel's own switch shows and hides. */
export function RedactedLogin(props: {
  account: string;
  revealed: boolean;
  label?: string;
  onToggle?: () => void;
}) {
  const content = () => (
    <span class="min-w-0 truncate font-mono text-2xs">
      <Show when={!props.revealed} fallback={props.account}>
        <span class="blur-xs select-none" aria-hidden="true">
          {redactedPlaceholder(props.account)}
        </span>
        <span class="sr-only">{props.label ?? "Hidden account"}</span>
      </Show>
    </span>
  );
  return (
    <Show when={props.onToggle} fallback={content()}>
      <button
        type="button"
        class="min-w-0 cursor-pointer rounded-sm text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-label={
          props.revealed
            ? `Toggle source control account visibility: ${props.account}`
            : "Toggle source control account visibility"
        }
        aria-pressed={props.revealed ? "true" : "false"}
        onClick={() => props.onToggle?.()}
      >
        {content()}
      </button>
    </Show>
  );
}
