import { defineEffect, type Effect, implementation } from "treflex";

interface ITypingElsewhereEffect extends Effect {
  $Type: "typingElsewhere";
}

/** Whether the caret is in a text field outside the terminal drawer, such as the message box. */
export const typingElsewhereEffect = defineEffect<ITypingElsewhereEffect, boolean>(
  "typingElsewhere",
  { settles: "sync" },
);

export const typingElsewhereImpl = implementation(typingElsewhereEffect, () => {
  const active = document.activeElement;
  return (
    active instanceof HTMLElement &&
    (active.isContentEditable || active.matches("input, textarea")) &&
    active.closest("[data-terminal-drawer]") === null
  );
});
