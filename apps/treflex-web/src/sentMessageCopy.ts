import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextClipboardHtml,
} from "@t3tools/shared/composerContextClipboard";
import { chatMarkdownClipboardPayload } from "@t3tools/shared/markdownClipboard";

import { copiedContext, type IContextRecord } from "./contextRecords";

// Follows onBodyCopyCapture in apps/web/src/components/chat/TimelineUserMessageRow.tsx.
/** Has a copy of selected words carry the records of the chips among them. */
export function copyWithRecords(
  event: ClipboardEvent,
  records: ReadonlyArray<IContextRecord>,
  source: { EnvironmentId: string; ThreadId: string | null },
): void {
  const selection = document.getSelection();
  if (records.length === 0 || event.clipboardData === null) return;
  if (selection === null || selection.isCollapsed) return;
  const chips: string[] = [];
  for (let index = 0; index < selection.rangeCount; index += 1) {
    // A diagram's source can hold a reference, but it is words, not a chip.
    for (const chip of selection
      .getRangeAt(index)
      .cloneContents()
      .querySelectorAll("[data-markdown-copy]:not([data-markdown-mermaid])"))
      chips.push(chip.getAttribute("data-markdown-copy") ?? "");
  }
  const context = copiedContext(chips.join("\n"), records, source);
  if (context === null) return;
  const copied = chatMarkdownClipboardPayload(selection);
  event.preventDefault();
  event.clipboardData.setData("text/plain", copied?.text ?? selection.toString());
  if (copied !== null)
    event.clipboardData.setData(
      "text/html",
      encodeComposerContextClipboardHtml(copied.text, context, copied.html),
    );
  event.clipboardData.setData(COMPOSER_CONTEXT_CLIPBOARD_MIME, context);
}
