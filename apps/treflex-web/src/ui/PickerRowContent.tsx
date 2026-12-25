import type { JSX } from "@solidjs/web";
import { children, Show } from "solid-js";

/** An icon centred on the title line, with an optional description under the title. */
export function PickerRowContent(props: {
  icon?: JSX.Element;
  title: JSX.Element;
  description?: JSX.Element;
  class?: string;
  variant?: "default" | "palette";
}) {
  const icon = children(() => props.icon);
  const description = children(() => props.description);
  const hasIcon = () => {
    const shown = icon();
    return shown !== undefined && shown !== null && typeof shown !== "boolean";
  };
  return (
    <span
      class={[
        "grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center",
        hasIcon() ? "gap-x-2" : "",
        props.class ?? "",
      ].join(" ")}
    >
      <Show when={hasIcon()}>
        <span class="flex min-h-5 items-center">{icon()}</span>
      </Show>
      <span
        class={`col-start-2 flex min-w-0 items-center gap-1.5${props.variant === "palette" ? " text-sm text-foreground" : ""}`}
      >
        {props.title}
      </span>
      <Show when={description()}>
        <span class="col-start-2 flex min-w-0 flex-col">{description()}</span>
      </Show>
    </span>
  );
}
