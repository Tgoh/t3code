import {
  isSameComposerContextPayload,
  stripInlineContextReferences,
} from "@t3tools/client-runtime/composer-editor/inline-context-references";
import type {
  ComposerContextClipboardFragment,
  ComposerContextId,
  ReviewCommentContextRecord,
} from "@t3tools/contracts";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  decodeComposerContextClipboardHtml,
  decodeComposerContextFragment,
  encodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  parseComposerContextHref,
  replaceComposerContextReferences,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import { insertReference } from "./composerMenu";
import type { IWireMessageContext } from "./Infrastructure/commandEffects";
import { randomId } from "./Infrastructure/randomId";

/** What a chip in a message stands for: a comment on lines, terminal text, a page element… */
export type IContextRecord = IWireMessageContext["records"][number];

const plain = <T>(held: T): T => JSON.parse(JSON.stringify(held)) as T;

export const isReviewComment = (
  record: IContextRecord | undefined,
): record is IContextRecord & ReviewCommentContextRecord =>
  record?.kind === "review-comment" && "diff" in record;

/** The records whose chips are in `text`, which are the ones that go with it. */
export function referencedRecords(
  text: string,
  records: ReadonlyArray<IContextRecord>,
): IContextRecord[] {
  if (records.length === 0) return [];
  const ids = new Set<string>(
    collectComposerContextReferences(text).map((reference) => reference.contextId),
  );
  return plain(records.filter((record) => ids.has(record.contextId)));
}

/** A message's records that a draft can hold; an attachment's stands for a file sent with it. */
export const draftableRecords = (context: IWireMessageContext | undefined): IContextRecord[] =>
  plain((context?.records ?? []).filter((record) => !("attachmentId" in record)));

/** Adds the records `held` lacks. One it has stays, since an edit to a file moves its comments. */
export function keepRecords(held: IContextRecord[], records: ReadonlyArray<IContextRecord>): void {
  for (const record of records)
    if (!held.some((known) => known.contextId === record.contextId)) held.push(plain(record));
}

export const contextOf = (records: IContextRecord[]): { Context?: IWireMessageContext } =>
  records.length === 0 ? {} : { Context: { version: 1, records } };

type IClipboardSource = ComposerContextClipboardFragment["source"];

// Follows selectedMessageContextFragment in apps/web/src/lib/composerContextRecords.ts.
/** What a copy of `text` carries so that its chips keep their records, or null when it has none. */
export function copiedContext(
  text: string,
  records: ReadonlyArray<IContextRecord>,
  source: { EnvironmentId: string; ThreadId: string | null },
): string | null {
  const held = referencedRecords(text, records);
  if (held.length === 0) return null;
  const shots = new Set(
    held.flatMap((record) =>
      "screenshotContextId" in record ? [record.screenshotContextId as string] : [],
    ),
  );
  const own = new Set(held.map((record) => record.contextId));
  const extra = records.filter(({ contextId }) => shots.has(contextId) && !own.has(contextId));
  return encodeComposerContextFragment({
    version: 1,
    source: {
      environmentId: source.EnvironmentId as IClipboardSource["environmentId"],
      ...(source.ThreadId === null
        ? {}
        : { threadId: source.ThreadId as NonNullable<IClipboardSource["threadId"]> }),
    },
    records: [...held, ...plain(extra)] as ComposerContextClipboardFragment["records"],
  });
}

// Follows readPastedComposerClipboard in apps/web/src/components/composerInlineTokenPaste.ts and
// importContextRecords in apps/web/src/components/chat/useComposerContextImport.ts.
/**
 * Pasted text and the records it brings. A record whose id the draft has for something else gets
 * another, in the text too. An attachment's record stays behind, since its file isn't copied.
 */
export function pastedContext(
  data: Pick<DataTransfer, "getData">,
  held: ReadonlyArray<IContextRecord>,
): { Text: string; Records: IContextRecord[] } | null {
  const copied =
    decodeComposerContextFragment(data.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME)) ??
    decodeComposerContextClipboardHtml(data.getData("text/html"));
  if (copied === null) return null;
  const text = data
    .getData("text/plain")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n");
  const context = { version: 1, records: copied.records } as unknown as IWireMessageContext;
  const renamed = new Map<string, ComposerContextId>();
  const records = referencedRecords(text, draftableRecords(context)).flatMap((record) => {
    const known = held.find(({ contextId }) => contextId === record.contextId);
    if (known === undefined) return [record];
    type IRecord = Parameters<typeof isSameComposerContextPayload>[0];
    if (isSameComposerContextPayload(known as IRecord, record as IRecord)) return [];
    const contextId = toKindScopedComposerContextId(record.kind, randomId());
    renamed.set(record.contextId, contextId);
    return [{ ...record, contextId } as IContextRecord];
  });
  return {
    Text: replaceComposerContextReferences(text, (reference) => {
      const contextId = renamed.get(reference.contextId);
      return contextId === undefined
        ? reference.source
        : formatComposerContextReference({ ...reference, contextId });
    }),
    Records: records,
  };
}

/** `text` with the record's chip at `at`, or on a line after it where the chip can't be read. */
export function withRecord(
  text: string,
  at: number,
  record: IContextRecord,
): { Text: string; Cursor: number } {
  const reference = formatComposerContextReference(record);
  const placed = insertReference(text, at, reference);
  // A chip put inside a code block stays code, and its record would not be sent.
  const count = (held: string) => collectComposerContextReferences(held).length;
  if (count(placed.Text) > count(text)) return placed;
  const after = `${text.trimEnd()}\n\n${reference} `;
  return { Text: after, Cursor: after.length };
}

const withoutTrailing = (text: string) => text.replace(/[ \t]+$/gmu, "");

// Follows appendHandoff in apps/web/src/components/pullRequest/pullRequestDetail.logic.ts.
/** `text` with `prompt` as its last paragraphs, unless it holds them already. */
export function withPrompt(text: string, prompt: string): string {
  const added = prompt.trim();
  if (added === "") return text;
  const present = withoutTrailing(stripInlineContextReferences(text)).trim();
  if (`\n\n${present}\n\n`.includes(`\n\n${withoutTrailing(added)}\n\n`)) return text;
  const kept = text.trimEnd();
  return kept === "" ? added : `${kept}\n\n${added}`;
}

export function sentRecord(
  href: string,
  records: ReadonlyArray<IContextRecord> | undefined,
): IContextRecord | undefined {
  const reference = parseComposerContextHref(href);
  return reference === null
    ? undefined
    : records?.find(
        (record) => record.contextId === reference.contextId && record.kind === reference.kind,
      );
}

export const withLabels = (text: string): string =>
  replaceComposerContextReferences(text, (reference) => reference.label);

// Follows deriveComposerSendTitle in apps/web/src/components/ChatView.logic.ts.
/** What a new thread's title starts from: the text, or the comment when there is nothing else. */
export function titleText(text: string, records: ReadonlyArray<IContextRecord>): string {
  const comment = records.find(isReviewComment);
  return comment !== undefined && replaceComposerContextReferences(text, () => "").trim() === ""
    ? `Review: ${comment.label}`
    : withLabels(text);
}
