import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";

import type { IContextRecord } from "../contextRecords";

/** A comment on two lines of `src/a.ts`, or a quote of them when `text` is empty. */
export const commentOn = (contextId: string, text = "Rename this") =>
  ({
    contextId,
    kind: "review-comment",
    label: "a.ts L4 to L5",
    sectionId: "file:src/a.ts",
    sectionTitle: "File comment",
    filePath: "src/a.ts",
    startIndex: 3,
    endIndex: 4,
    rangeLabel: "L4 to L5",
    text,
    diff: "const a = 1;\nconst b = 2;",
    fenceLanguage: "ts",
  }) as IContextRecord;

export const chipOf = (record: IContextRecord): string => formatComposerContextReference(record);
