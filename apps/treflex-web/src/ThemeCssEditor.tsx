// Follows apps/web/src/components/settings/ThemeCssEditor.tsx.
import { createSignal, createUniqueId } from "solid-js";

import { Button } from "./ui/Button";

const START = { Line: 1, Column: 1 };
const INDENT = /^(?: {1,2}|\t)/;

export function ThemeCssEditor(props: { value: string; onChange: (css: string) => void }) {
  const hint = createUniqueId();
  const [position, setPosition] = createSignal(START);
  const [tabIndents, setTabIndents] = createSignal(true);

  const locate = (editor: HTMLTextAreaElement) => {
    const caret =
      editor.selectionDirection === "backward" ? editor.selectionStart : editor.selectionEnd;
    const lines = editor.value.slice(0, caret).split("\n");
    setPosition({ Line: lines.length, Column: lines.at(-1)!.length + 1 });
  };
  const replaceSelection = (editor: HTMLTextAreaElement, text: string) => {
    // Deprecated, but the only insertion that Ctrl+Z can undo.
    if (!document.execCommand("insertText", false, text))
      editor.setRangeText(text, editor.selectionStart, editor.selectionEnd, "end");
    props.onChange(editor.value);
    locate(editor);
  };
  const indent = (editor: HTMLTextAreaElement, outward: boolean) => {
    const { selectionStart: start, selectionEnd: end, value } = editor;
    const lineStart = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
    if (start === end && !outward) return replaceSelection(editor, "  ");
    if (start === end) {
      const held = INDENT.exec(value.slice(lineStart))?.[0] ?? "";
      if (held === "") return;
      editor.setSelectionRange(lineStart, lineStart + held.length);
      replaceSelection(editor, "");
      const caret = Math.max(lineStart, start - held.length);
      editor.setSelectionRange(caret, caret);
      return;
    }
    // A selection ending at a line's start leaves that next line alone.
    const blockEnd = value[end - 1] === "\n" ? end - 1 : end;
    const block = value
      .slice(lineStart, blockEnd)
      .split("\n")
      .map((line) => (outward ? line.replace(INDENT, "") : `  ${line}`))
      .join("\n");
    editor.setSelectionRange(lineStart, blockEnd);
    replaceSelection(editor, block);
    editor.setSelectionRange(lineStart, lineStart + block.length);
  };
  const onKeyDown = (event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const editor = event.currentTarget;
    if (event.key === "Escape" && (tabIndents() || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      setTabIndents(false);
    } else if (event.key === "Tab" && tabIndents()) {
      event.preventDefault();
      indent(editor, event.shiftKey);
      locate(editor);
    } else if (event.key === "Enter" && editor.selectionStart === editor.selectionEnd) {
      const line = editor.value.slice(0, editor.selectionStart).split("\n").at(-1) ?? "";
      event.preventDefault();
      replaceSelection(
        editor,
        `\n${/^[\t ]*/.exec(line)?.[0] ?? ""}${line.trimEnd().endsWith("{") ? "  " : ""}`,
      );
    }
  };
  return (
    <div class="space-y-2">
      <div class="overflow-hidden rounded-lg border border-input bg-code text-foreground focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/24 focus-within:ring-inset">
        <textarea
          aria-label="Custom CSS"
          aria-describedby={hint}
          autocapitalize="off"
          autocomplete="off"
          autocorrect="off"
          spellcheck="false"
          wrap="off"
          class="block h-52 w-full resize-none bg-transparent p-3 font-mono text-xs leading-5 outline-none"
          value={props.value}
          onFocus={() => setTabIndents(true)}
          onInput={(event) => {
            props.onChange(event.currentTarget.value);
            locate(event.currentTarget);
          }}
          onSelect={(event) => locate(event.currentTarget)}
          onKeyDown={onKeyDown}
        />
        <div class="flex items-center justify-between border-t border-input px-3 py-1 font-mono text-xs">
          <span>CSS</span>
          <span>
            Ln {position().Line}, Col {position().Column}
          </span>
        </div>
      </div>
      <div class="flex items-start justify-between gap-2">
        <p id={hint} class="text-xs text-muted-foreground">
          {tabIndents()
            ? "Tab indents. Shift+Tab unindents. Press Escape, then Tab to leave."
            : "Tab moves to the next control."}
        </p>
        <Button
          size="xs"
          variant="ghost"
          disabled={props.value === ""}
          onClick={() => {
            props.onChange("");
            setPosition(START);
          }}
        >
          Clear CSS
        </Button>
      </div>
    </div>
  );
}
