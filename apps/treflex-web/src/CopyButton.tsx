import type { JSX } from "@solidjs/web";
import { createSignal, Match, Switch } from "solid-js";

import { copyHtml, copyText } from "./clipboard";
import { Check, Copy, X } from "./icons";
import { Button } from "./ui/Button";
import { ANCHORED_COPY_TOAST_TIMEOUT_MS, showAnchoredCopyErrorToast } from "./ui/Toast";

/**
 * `icon-xs` is the code block's, which doesn't colour the check or disable while it shows, and
 * marks a failed copy with an X where a message's copy shows stock's anchored error toast.
 */
export function CopyButton(props: {
  text: string;
  /** An HTML flavour to copy with the text. */
  html?: string | undefined;
  label: string;
  size?: "xs" | "icon-xs";
  icon?: JSX.Element;
}) {
  const [outcome, setOutcome] = createSignal<"idle" | "copied" | "failed">("idle");
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const codeBlock = () => props.size === "icon-xs";
  const copy = async () => {
    const copied = await (props.html === undefined
      ? copyText(props.text)
      : copyHtml(props.text, props.html));
    if (!copied && !codeBlock()) {
      showAnchoredCopyErrorToast(button(), "Failed to copy text to the clipboard.");
      return;
    }
    setOutcome(copied ? "copied" : "failed");
    setTimeout(() => setOutcome("idle"), ANCHORED_COPY_TOAST_TIMEOUT_MS);
  };
  return (
    <Button
      ref={setButton}
      variant="ghost-muted"
      size={props.size ?? "xs"}
      aria-label={outcome() === "failed" ? "Couldn't copy" : props.label}
      data-tip={props.label}
      disabled={!codeBlock() && outcome() !== "idle"}
      onClick={() => void copy()}
    >
      <Switch fallback={props.icon ?? <Copy class="size-3" />}>
        <Match when={outcome() === "copied"}>
          <Check class={codeBlock() ? "size-3" : "size-3 text-primary"} />
        </Match>
        <Match when={outcome() === "failed"}>
          <X class="size-3" />
        </Match>
      </Switch>
    </Button>
  );
}
