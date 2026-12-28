import { createEffect, createSignal, Show, untrack } from "solid-js";

import { streamedHighlight } from "./codeHighlight";
import type { IStreamedHighlight } from "./codeHighlighter";
import type { ICodeTheme } from "./codeThemes";
import { cleanupRef } from "./ui/cleanupRef";

/**
 * Code highlighted as it's written. Mount it anew for another language or colour scheme. A finished
 * line's elements stay, so a selection in it lasts.
 */
export function StreamedCode(props: { text: string; language: string; scheme: ICodeTheme }) {
  const [streamed, setStreamed] = createSignal<IStreamedHighlight | null>(null);
  const attach = cleanupRef((element: HTMLDivElement) => {
    let gone = false;
    let made: IStreamedHighlight | null = null;
    void untrack(() => streamedHighlight(element, props.language, props.scheme)).then(
      (held) => {
        if (gone) return held.Dispose();
        made = held;
        setStreamed(held);
      },
      (error: unknown) => console.warn("Code highlighting failed", error),
    );
    return () => {
      gone = true;
      made?.Dispose();
    };
  });
  createEffect(
    () => [streamed(), props.text] as const,
    ([held, text]) => held?.Draw(text),
  );
  return (
    <>
      <Show when={streamed() === null}>
        <pre>
          <code>{props.text}</code>
        </pre>
      </Show>
      <div ref={attach} class="[&_:is(pre,.shiki,.diffs)]:bg-transparent!" />
    </>
  );
}
