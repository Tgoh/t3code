import type { ReviewCommentContextRecord } from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  parseComposerContextHref,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";

import { insertReference } from "./composerMenu";
import type { IWireMessageContext } from "./Infrastructure/commandEffects";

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
