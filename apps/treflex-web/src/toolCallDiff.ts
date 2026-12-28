import { parseDiffFromFile, processFile } from "@pierre/diffs";
import type { FileDiffMetadata } from "@pierre/diffs/types";
import { FILE_HEADERS_ONLY, formatPatch, structuredPatch } from "diff";

import type { IFileChange } from "./Diff";
import { GIT_IGNORED_WHITESPACE } from "./diffFileContents";
import { fileDiffPath, type IRenderablePatch, renderablePatch } from "./diffRendering";

// Follows apps/web/src/lib/toolCallDiff.ts, and `ignoreWhitespace` in
// apps/web/src/lib/diffRendering.ts.

type IRecordedChange = Pick<IFileChange, "diffStr" | "fileName" | "changes" | "oldStr" | "newStr"> &
  Partial<Pick<IFileChange, "status" | "operation">>;

export interface IToolCallDiff {
  Patch: string | undefined;
  /** The file's text before and after, for a provider that records no patch. */
  Content: { Label: string; Text: string }[];
  Truncated: boolean;
}

function toolCallPatch(
  item: Pick<IRecordedChange, "diffStr" | "fileName" | "changes" | "operation">,
): string | undefined {
  let patch = item.diffStr;
  if (!patch) return patch;
  const change = item.changes?.[0];
  // Multi-file `Index:` (OpenCode) and `diff --git` (Codex) patches are never raw file contents.
  const multiFilePatch =
    (item.changes?.length ?? 0) > 1 &&
    (patch.startsWith("Index: ") || patch.startsWith("diff --git "));
  const rawFileOperation =
    !multiFilePatch && (change?.operation === "add" || change?.operation === "delete");
  // OpenCode 1 omits lone add/delete changes; OpenCode 2 keeps one `added`/`deleted` entry.
  const added = item.operation === "create";
  const op = added ? "added" : item.operation === "delete" ? "deleted" : "";
  const loneChange = !change || (item.changes?.length === 1 && change.operation === op);
  const header =
    op && loneChange && !patch.includes("\ndiff --git ")
      ? /^Index: [^\r\n]+\r?\n=+\r?\n--- ([^\r\n]+)\r?\n\+\+\+ ([^\r\n]+)(\r?\n|$)/.exec(patch)
      : null;
  if (header) {
    const body = patch.slice(header[0].length);
    const side = header[added ? 2 : 1]!.split("\t")[0]!.trim();
    const isNull = ["/dev/null", '"/dev/null"', "'/dev/null'"].includes(side);
    if (isNull || /^(?:Binary files .+ differ|GIT binary patch)\r?$/m.test(body)) return patch;
    const parsed = renderablePatch(patch, "tool-call-format");
    const file = parsed?.Kind === "files" && parsed.Files.length === 1 ? parsed.Files[0] : null;
    const oppositeLines = added ? file?.deletionLines.length : file?.additionLines.length;
    if (file?.type !== "change" || oppositeLines) return patch;
    const eol = header[3] || "\n";
    const [a, b] = [JSON.stringify(`a/${file.name}`), JSON.stringify(`b/${file.name}`)];
    return `diff --git ${a} ${b}${eol}${added ? "new" : "deleted"} file mode 100644${eol}--- ${added ? "/dev/null" : a}${eol}+++ ${added ? b : "/dev/null"}${eol}${body}`;
  }
  if (patch.startsWith("diff --git ") || patch.startsWith("--- ")) {
    if (!rawFileOperation) return patch;
    const parsed = renderablePatch(patch, "tool-call-format");
    if (
      parsed?.Kind === "files" &&
      parsed.Files.every((file) => {
        const path = fileDiffPath(file).replaceAll("\\", "/");
        // A multi-file patch gives an empty added or deleted file a header and no hunk.
        return (
          (file.hunks.length > 0 || (item.changes?.length ?? 0) > 1) &&
          item.changes?.some((recorded) => {
            const recordedPath = recorded.path.replaceAll("\\", "/");
            return (
              (recorded.operation === "add"
                ? file.deletionLines.length === 0
                : recorded.operation === "delete"
                  ? file.additionLines.length === 0
                  : true) &&
              (recordedPath === path || recordedPath.endsWith(`/${path}`))
            );
          })
        );
      })
    )
      return patch;
  }
  // Codex can record added/deleted file contents or bare hunks instead of a complete patch.
  if (rawFileOperation || !patch.trimStart().startsWith("@@ ")) {
    if (!rawFileOperation) return patch;
    const lines = patch.split("\n");
    const hasFinalNewline = patch.endsWith("\n");
    if (hasFinalNewline) lines.pop();
    const adds = change.operation === "add";
    const range = `1,${lines.length}`;
    patch = `@@ -${adds ? "0,0" : range} +${adds ? range : "0,0"} @@\n${lines.map((line) => `${adds ? "+" : "-"}${line}`).join("\n")}\n${hasFinalNewline ? "" : "\\ No newline at end of file\n"}`;
  }
  const oldPath = change?.oldPath ?? item.fileName;
  const newPath = change?.path ?? item.fileName;
  const before = change?.operation === "add" ? "/dev/null" : JSON.stringify(`a/${oldPath}`);
  const after = change?.operation === "delete" ? "/dev/null" : JSON.stringify(`b/${newPath}`);
  const mode =
    change?.operation === "add"
      ? "new file mode 100644\n"
      : change?.operation === "delete"
        ? "deleted file mode 100644\n"
        : "";
  return `diff --git ${JSON.stringify(`a/${oldPath}`)} ${JSON.stringify(`b/${newPath}`)}\n${mode}--- ${before}\n+++ ${after}\n${patch.trimStart()}`;
}

// Claude records absolute paths; name files under the workspace relative to it, as other diffs do.
// Only headers change: from the start, `diff --git`, `Index:`, or `---`/`+++` after an empty line.
function relativeHeaderPaths(
  patch: string | undefined,
  workspaceRoot: string | undefined,
): string | undefined {
  const windows = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(workspaceRoot ?? "");
  const segments = workspaceRoot?.split(windows ? /[\\/]+/ : /\/+/);
  while (segments?.at(-1) === "") segments.pop();
  if (!patch || !segments?.some(Boolean)) return patch;
  // A matching POSIX header must contain the last workspace segment, raw or Git-quoted.
  const leaf = segments.at(-1)!;
  if (!windows && !patch.includes(leaf) && !patch.includes(JSON.stringify(leaf).slice(1, -1)))
    return patch;
  const separator = windows ? String.raw`[\\/]+` : "/+";
  const headerPrefix = (quoted: boolean) => {
    const root = segments
      .map((segment) => (quoted ? JSON.stringify(segment).slice(1, -1) : segment))
      .map((segment) => segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(separator);
    return new RegExp(`^(${quoted ? '"' : ""}(?:[ab]/)?)${root}${separator}`, windows ? "i" : "");
  };
  const rawPrefix = headerPrefix(false);
  const quotedPrefix = headerPrefix(true);
  const relative = (name: string) =>
    name.replace(name.startsWith('"') ? quotedPrefix : rawPrefix, "$1");
  let inHeader = true;
  return patch
    .split("\n")
    .map((line, index, lines) => {
      if (line.startsWith("diff --git ")) {
        inHeader = true;
        // Split the names as Pierre's parser does, so a name containing a space stays whole.
        const names =
          /^diff --git ("a\/(?:[^"\\]|\\.)*"|a\/.+?) ("b\/(?:[^"\\]|\\.)*"|b\/.+?)(\r?)$/.exec(
            line,
          );
        return names ? `diff --git ${relative(names[1]!)} ${relative(names[2]!)}${names[3]}` : line;
      }
      if (line.startsWith("Index: ")) {
        inHeader = true;
        return "Index: " + relative(line.slice("Index: ".length));
      }
      if (line.startsWith("@@")) inHeader = false;
      else if (
        (lines[index - 1] === "" || lines[index - 1] === "\r") &&
        line.startsWith("--- ") &&
        lines[index + 1]?.startsWith("+++ ")
      )
        inHeader = true;
      const name = inHeader ? /^(---|\+\+\+)(\s+)(.*)$/s.exec(line) : null;
      return name ? `${name[1]}${name[2]}${relative(name[3]!)}` : line;
    })
    .join("\n");
}

function recordedText(value: string | undefined): { Text: string | undefined; Truncated: boolean } {
  const suffix = "\n… output truncated for transport";
  const truncated = value !== undefined && value.endsWith(suffix);
  return { Text: truncated ? value.slice(0, -suffix.length) : value, Truncated: truncated };
}

/** The patch a file-changing tool call recorded, in whichever shape its provider keeps one. */
export function toolCallDiff(item: IRecordedChange, workspaceRoot?: string): IToolCallDiff {
  const diff = recordedText(item.diffStr);
  const change = item.changes?.[0];
  const emptyContent = diff.Text === "" ? "" : undefined;
  const before = recordedText(
    item.oldStr ?? (change?.operation === "delete" ? emptyContent : undefined),
  );
  const after = recordedText(
    item.newStr ?? (change?.operation === "add" ? emptyContent : undefined),
  );
  const truncated = diff.Truncated || before.Truncated || after.Truncated;
  const recorded =
    !diff.Text?.trim() &&
    !truncated &&
    item.status === "completed" &&
    (item.changes?.length ?? 0) <= 1 &&
    before.Text !== undefined &&
    after.Text !== undefined &&
    before.Text !== after.Text
      ? structuredPatch(
          change?.oldPath ?? item.fileName,
          change?.path ?? item.fileName,
          before.Text,
          after.Text,
          undefined,
          undefined,
          { context: 3, maxEditLength: 1_000 },
        )
      : undefined;
  // A cut inside a later file's header leaves a section without a hunk, which parses as a nameless file.
  let diffText = diff.Text;
  if (diff.Truncated && diffText && (item.changes?.length ?? 0) > 1) {
    const lastHeader = Math.max(
      diffText.lastIndexOf("\ndiff --git "),
      diffText.lastIndexOf("\nIndex: "),
    );
    if (lastHeader >= 0 && !diffText.includes("\n@@", lastHeader))
      diffText = diffText.slice(0, lastHeader + 1);
  }
  const patch =
    recorded && recorded.hunks.length > 0
      ? formatPatch(recorded, FILE_HEADERS_ONLY)
      : toolCallPatch({ ...item, ...(diffText === undefined ? {} : { diffStr: diffText }) });
  return {
    Patch: relativeHeaderPaths(patch, workspaceRoot),
    Content: patch?.trim()
      ? []
      : [
          { Label: "Recorded content before", Text: before.Text },
          { Label: "Recorded content after", Text: after.Text },
        ].filter((entry): entry is { Label: string; Text: string } => entry.Text !== undefined),
    Truncated: truncated,
  };
}

// A diff costs lines times edits, so a rewritten file would freeze the app. A line that only one
// side has never matches: leaving those lines out and putting them back gives the same rows.
function diffStrippedText(oldText: string, newText: string) {
  const oldLines = oldText.split("\n").slice(0, -1);
  const newLines = newText.split("\n").slice(0, -1);
  const inOld = new Set(oldLines);
  const inNew = new Set(newLines);
  const oldShared = [...oldLines.keys()].filter((index) => inNew.has(oldLines[index]!));
  const newShared = [...newLines.keys()].filter((index) => inOld.has(newLines[index]!));
  const shared = parseDiffFromFile(
    { name: "a", contents: oldShared.map((index) => `${oldLines[index]}\n`).join("") },
    { name: "b", contents: newShared.map((index) => `${newLines[index]}\n`).join("") },
    { context: Infinity, preferredDiffLib: "@pierre/patches" },
  ).hunks[0]?.hunkContent ?? [
    { type: "context", lines: oldShared.length, additionLineIndex: 0, deletionLineIndex: 0 },
  ];
  let patch = `--- a\n+++ b\n@@ -1,${oldLines.length} +1,${newLines.length} @@\n`;
  let oldIndex = 0;
  let newIndex = 0;
  const addChanges = (oldEnd = oldLines.length, newEnd = newLines.length) => {
    while (oldIndex < oldEnd) patch += `-${oldLines[oldIndex++]}\n`;
    while (newIndex < newEnd) patch += `+${newLines[newIndex++]}\n`;
  };
  for (const block of shared) {
    if (block.type === "change") continue;
    for (let line = 0; line < block.lines; line += 1) {
      addChanges(
        oldShared[block.deletionLineIndex + line],
        newShared[block.additionLineIndex + line],
      );
      patch += ` ${oldLines[oldIndex++]}\n`;
      newIndex += 1;
    }
  }
  addChanges();
  return processFile(patch)?.hunks[0];
}

const strippedLines = (lines: readonly string[], start: number, count: number): string =>
  lines
    .slice(start, start + count)
    .map((line) => `${line.replace(GIT_IGNORED_WHITESPACE, "")}\n`)
    .join("");

export function hideWhitespaceChanges(file: FileDiffMetadata): FileDiffMetadata {
  let splitDelta = 0;
  let unifiedDelta = 0;
  const hunks = file.hunks.map((hunk) => {
    const moved = {
      ...hunk,
      splitLineStart: hunk.splitLineStart + splitDelta,
      unifiedLineStart: hunk.unifiedLineStart + unifiedDelta,
    };
    // Re-diffing a one-sided hunk hides nothing but can move changed lines onto repeated context.
    if (hunk.additionLines === 0 || hunk.deletionLines === 0) return moved;
    const oldText = strippedLines(file.deletionLines, hunk.deletionLineIndex, hunk.deletionCount);
    const newText = strippedLines(file.additionLines, hunk.additionLineIndex, hunk.additionCount);
    const filtered = oldText === newText ? undefined : diffStrippedText(oldText, newText);
    const next = {
      ...moved,
      additionLines: filtered?.additionLines ?? 0,
      deletionLines: filtered?.deletionLines ?? 0,
      hunkContent: filtered
        ? filtered.hunkContent.map((content) => ({
            ...content,
            additionLineIndex: content.additionLineIndex + hunk.additionLineIndex,
            deletionLineIndex: content.deletionLineIndex + hunk.deletionLineIndex,
          }))
        : [
            {
              type: "context" as const,
              lines: hunk.additionCount,
              additionLineIndex: hunk.additionLineIndex,
              deletionLineIndex: hunk.deletionLineIndex,
            },
          ],
      splitLineCount: filtered?.splitLineCount ?? hunk.additionCount,
      unifiedLineCount: filtered?.unifiedLineCount ?? hunk.additionCount,
    };
    splitDelta += next.splitLineCount - hunk.splitLineCount;
    unifiedDelta += next.unifiedLineCount - hunk.unifiedLineCount;
    return next;
  });
  return {
    ...file,
    hunks,
    splitLineCount: file.splitLineCount + splitDelta,
    unifiedLineCount: file.unifiedLineCount + unifiedDelta,
    ...(file.cacheKey ? { cacheKey: `${file.cacheKey}:ignore-whitespace` } : {}),
  };
}

/** A recorded patch, whose whitespace changes only the client can hide: Git isn't asked for it. */
export function recordedPatch(
  patch: string | undefined,
  cacheScope: string,
  ignoreWhitespace: boolean,
): IRenderablePatch | null {
  const held = renderablePatch(patch, cacheScope);
  return held?.Kind === "files" && ignoreWhitespace
    ? { Kind: "files", Files: held.Files.map(hideWhitespaceChanges) }
    : held;
}
