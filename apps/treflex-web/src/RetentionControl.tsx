import { createMemo, createSignal, onSettled, Show } from "solid-js";

import { MAX_RETENTION_DAYS } from "./settingsPages";
import { NumberFieldGroup, NumberFieldInput, NumberFieldStep } from "./ui/NumberField";
import { Switch } from "./ui/Switch";

const FIRST_AGE = 8;

interface IRetention {
  Text: string;
  Typed: boolean;
  /** An age waiting for focus to leave the row, so a step past it never saves it. */
  Held: number | null;
  /** A rule switched on but not saved yet, or its first save on the way. */
  Enabling: "draft" | { Days: number } | null;
  SwitchedOff: boolean;
}

const fresh = (saved: number | null): IRetention => ({
  Text: saved === null ? "" : String(saved),
  Typed: false,
  Held: null,
  Enabling: null,
  SwitchedOff: false,
});

const daysOf = (text: string): number | null => {
  const plain = text.replace(/[\s,]/g, "");
  return /^\d+$/.test(plain) ? Number(plain) : null;
};

// Follows RetentionControl in apps/web/src/components/settings/StorageSettings.tsx.
/**
 * A cleanup rule's switch and its age in days. Saving an age can start a cleanup, so switching a
 * rule on saves nothing until an age is entered.
 */
export function RetentionControl(props: {
  label: string;
  value: number | null;
  min: number;
  /** Saves an age, or null for off, and says whether the server took it. */
  onSave: (value: number | null) => Promise<boolean>;
}) {
  const saved = createMemo(() => props.value);
  const [state, setDraft] = createSignal<IRetention>(() => fresh(saved()));
  const change = (next: Partial<IRetention>) => setDraft({ ...state(), ...next });
  const pending = () => {
    const enabling = state().Enabling;
    return enabling !== null && enabling !== "draft" ? enabling : null;
  };
  const on = () => (saved() !== null && !state().SwitchedOff) || state().Enabling !== null;
  const shown = () => {
    const days = pending()?.Days ?? saved();
    return days === null ? "" : String(days);
  };
  const clamp = (days: number) => Math.min(MAX_RETENTION_DAYS, Math.max(props.min, days));
  let row: HTMLDivElement | undefined;

  const commit = (age: number) => {
    const days = clamp(age);
    const committed: IRetention = {
      ...fresh(days),
      Enabling: saved() === null ? { Days: days } : null,
    };
    if (days === (pending()?.Days ?? saved())) {
      change({ Text: committed.Text, Typed: false, Held: null });
      return;
    }
    setDraft(committed);
    void props.onSave(days).then((taken) => {
      if (!taken) setDraft((held) => (held === committed ? fresh(saved()) : held));
    });
  };

  const switchOff = () => {
    if (saved() === null && pending() === null) {
      setDraft(fresh(null));
      return;
    }
    const off: IRetention = { ...fresh(saved()), SwitchedOff: true };
    setDraft(off);
    void props.onSave(null).then((taken) => {
      if (!taken) setDraft((held) => (held === off ? fresh(saved()) : held));
    });
  };

  const step = (by: number) => {
    const from = daysOf(state().Text) ?? saved() ?? FIRST_AGE;
    const days = clamp(from + by);
    if (saved() === null) change({ Text: String(days), Typed: false, Held: days });
    else commit(days);
  };

  /** Drops what can't be saved: an unreadable age, and a rule that was never given one. */
  const revert = () =>
    change({
      Text: shown(),
      Typed: false,
      Held: null,
      Enabling: pending(),
    });

  const leave = (event: FocusEvent) => {
    if (!on()) return;
    const inside = event.relatedTarget instanceof Node && row?.contains(event.relatedTarget);
    const { Typed, Text, Held } = state();
    const age = Typed ? daysOf(Text) : Held;
    if (inside !== true) {
      if (age === null) revert();
      else commit(age);
    } else if (Typed) {
      if (age === null) change({ Text: shown(), Typed: false });
      else change({ Text: String(clamp(age)), Typed: false, Held: clamp(age) });
    }
  };

  const onInputKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === "Escape") event.stopPropagation();
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      step(event.key === "ArrowUp" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const { Typed, Text, Held, Enabling } = state();
      const age = Typed ? daysOf(Text) : (Held ?? (Enabling === "draft" ? daysOf(Text) : null));
      if (age !== null) commit(age);
      else if (Typed) revert();
    }
  };

  const onRowKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
    const { Typed, Held, Enabling } = state();
    if (!Typed && Held === null && Enabling !== "draft") return;
    event.preventDefault();
    event.stopPropagation();
    revert();
  };

  const onStep = (by: number) => (button: HTMLButtonElement) => {
    // Focus has to be in the row for leaving it to save a stepped age.
    if (row?.contains(document.activeElement) !== true) button.focus();
    step(by);
  };

  return (
    <div
      ref={(element) => {
        row = element;
      }}
      class="flex items-center gap-3"
      onFocusOut={leave}
      onKeyDown={onRowKeyDown}
    >
      <Show when={on()} fallback={<span class="text-xs text-muted-foreground">Off</span>}>
        <NumberFieldGroup>
          <NumberFieldStep
            direction="decrement"
            label={`Decrease ${props.label}`}
            onStep={onStep(-1)}
          />
          <AgeInput
            label={`${props.label} in days`}
            text={state().Text}
            focused={state().Enabling === "draft"}
            onText={(text) => change({ Text: text, Typed: true, Held: null })}
            onKeyDown={onInputKeyDown}
          />
          <span aria-hidden="true" class="self-center pr-2 text-xs">
            {daysOf(state().Text) === 1 ? "day" : "days"}
          </span>
          <NumberFieldStep
            direction="increment"
            label={`Increase ${props.label}`}
            onStep={onStep(1)}
          />
        </NumberFieldGroup>
      </Show>
      <Switch
        aria-label={props.label}
        checked={on()}
        // Keeps focus in the age field, so switching off never saves an edited age first.
        onMouseDown={(event) => event.preventDefault()}
        onCheckedChange={(enabled) => {
          if (enabled) setDraft({ ...fresh(saved()), Text: String(FIRST_AGE), Enabling: "draft" });
          else switchOff();
        }}
      />
    </div>
  );
}

function AgeInput(props: {
  label: string;
  text: string;
  focused: boolean;
  onText: (text: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  let input: HTMLInputElement | undefined;
  // A new rule's field takes focus as it appears, so leaving it unsaved switches the rule back off.
  onSettled(() => {
    if (props.focused) input?.focus();
  });
  return (
    <NumberFieldInput
      ref={(element: HTMLInputElement) => {
        input = element;
      }}
      aria-label={props.label}
      value={props.text}
      onInput={(event) => props.onText(event.currentTarget.value)}
      onKeyDown={props.onKeyDown}
    />
  );
}
