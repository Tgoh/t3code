import {
  commandHighlightLanguage,
  withVisibleControlCharacters,
} from "@t3tools/client-runtime/work-log/command-label";
import {
  type FileReadExcerpt,
  fileReadExcerpt,
  fileSearchFailureText,
  groupFileSearchResults,
  isJsonToolText,
  toolArgumentLanguage,
  toolCallLines,
  turnItemOutputImages,
  turnItemOutputText,
} from "@t3tools/client-runtime/work-log/item-detail";
import { toolGroupAction } from "@t3tools/client-runtime/work-log/presentation";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { splitSearchText } from "@t3tools/shared/paletteSearch";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

import { AnsweredFile } from "./AnsweredFile";
import { cachedHighlight, fileTokenizer, highlight } from "./codeHighlight";
import { CommandOutput, ToolDetailNote } from "./CommandOutput";
import Environment from "./Environment";
import {
  CHUNK_END_ATTRIBUTE,
  FILE_READ_CHUNK_SIZE,
  type HighlightedChunk,
  highlightFileRead,
} from "./fileReadHighlighting";
import { ExternalLink } from "./icons";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { ViewedImage } from "./Markdown";
import type { IToolDetail } from "./ToolDetail";
import {
  fileChangeInspectorPaths,
  fileReadNotFoundText,
  fileSearchInspectorShowsPattern,
  jsonWrapPoints,
  labelNamesFile,
  matchRanges,
  patternMatcher,
  visibleLine,
} from "./toolInspectorLogic";
import { Button, InlineButton } from "./ui/Button";
import { Caught } from "./ui/Caught";
import { cleanupRef } from "./ui/cleanupRef";
import { ADDED_TEXT, REMOVED_TEXT } from "./ui/notes";
import { answeredQuestions, formatWorkspaceRelativePath, workLogEntry } from "./workLog";
import { useWorkspaceRoot } from "./workspaceRoot";
import { colorScheme } from "./Preferences";
import { useProvider, useSelect } from "treflex-solid";

/** The item types whose expanded row shows stock's per-tool detail. */
export const INSPECTED_TYPES = new Set<IWireTurnItem["type"]>([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "approval_request",
  "user_input_request",
]);

const MONO = "font-mono text-[13px] leading-relaxed wrap-anywhere whitespace-pre-wrap select-text";

function JsonText(props: { text: string }) {
  return (
    <For each={jsonWrapPoints(props.text)}>
      {(part, index) => (
        <>
          {index() > 0 ? <wbr /> : null}
          {part}
        </>
      )}
    </For>
  );
}

const withJsonWrapPoints = (html: string) =>
  html.replace(/>([^<]+)</gu, (_, text: string) => `>${jsonWrapPoints(text).join("<wbr>")}<`);

function HighlightedText(props: { text: string; language: string }) {
  const environment = useProvider(Environment);
  const environmentColorScheme = useSelect(colorScheme, environment);
  const [loads, setLoads] = createSignal(0);
  const html = createMemo(() => {
    loads();
    const markup = cachedHighlight(props.text, props.language, environmentColorScheme());
    return markup !== null && props.language === "json" ? withJsonWrapPoints(markup) : markup;
  });
  createEffect(
    () =>
      html() === null ? ([props.text, props.language, environmentColorScheme()] as const) : null,
    (missing) => {
      if (missing === null) return;
      void highlight(...missing).then(
        () => setLoads((count) => count + 1),
        (error: unknown) => console.warn("Code highlighting failed", error),
      );
    },
  );
  return (
    <Show
      when={html()}
      fallback={props.language === "json" ? <JsonText text={props.text} /> : props.text}
    >
      {(markup) => (
        <span
          class="[&_:is(pre,code,.shiki)]:m-0 [&_:is(pre,code,.shiki)]:bg-transparent! [&_:is(pre,code,.shiki)]:p-0 [&_:is(pre,code,.shiki)]:font-[inherit] [&_:is(pre,code,.shiki)]:whitespace-pre-wrap"
          innerHTML={markup()}
        />
      )}
    </Show>
  );
}

function StructuredValue(props: {
  value: unknown;
  highlightJson?: boolean;
  language?: "typescript" | "html" | "json";
  inline?: boolean;
}) {
  const text = () =>
    typeof props.value === "string" ? props.value : JSON.stringify(props.value, null, 2);
  const language = () =>
    props.language ?? (props.highlightJson && isJsonToolText(text()) ? "json" : null);
  const plain = () => (language() === "json" ? <JsonText text={text()} /> : text());
  const body = () => (
    <Caught fallback={plain()}>
      <Show when={language()} fallback={text()}>
        {(held) => <HighlightedText text={text()} language={held()} />}
      </Show>
    </Caught>
  );
  return (
    <Show when={text()}>
      <Show
        when={props.inline}
        fallback={
          <pre class={`m-0 max-h-80 overflow-auto text-muted-foreground ${MONO}`}>{body()}</pre>
        }
      >
        <span>{body()}</span>
      </Show>
    </Show>
  );
}

// Follows ShellCommandBlock in apps/web/src/components/chat/ShellCommandBlock.tsx.
export function ShellCommandBlock(props: {
  command: string;
  status?: JSX.Element;
  children: JSX.Element;
}) {
  const code = () => withVisibleControlCharacters(props.command.trim());
  return (
    <div class="overflow-hidden rounded-lg border border-border bg-code text-[13px] select-text">
      <div class="flex items-baseline gap-2 bg-foreground/5 px-3 py-1.5 empty:hidden">
        <Show when={code()}>
          {(held) => (
            <>
              <span aria-hidden="true" class="font-mono text-muted-foreground select-none">
                $
              </span>
              <CollapsibleCommand code={held()} />
            </>
          )}
        </Show>
        {props.status}
      </div>
      <div
        role="region"
        aria-label="Output"
        class="border-t border-border px-3 py-1.5 font-mono whitespace-pre-wrap wrap-anywhere empty:hidden"
      >
        {props.children}
      </div>
    </div>
  );
}

function CollapsibleCommand(props: { code: string }) {
  const id = createUniqueId();
  const [expanded, setExpanded] = createSignal(false);
  const [clipped, setClipped] = createSignal(false);
  const measure = cleanupRef((box: HTMLDivElement) => {
    const observer = new ResizeObserver(() => setClipped(box.scrollHeight > box.clientHeight + 1));
    observer.observe(box);
    return () => observer.disconnect();
  });
  return (
    <div class="min-w-0 flex-1">
      <div
        id={id}
        ref={measure}
        class={`font-mono wrap-anywhere whitespace-pre-wrap text-foreground/85 ${expanded() ? "" : "line-clamp-4"}`}
      >
        <Caught fallback={props.code}>
          <HighlightedText text={props.code} language={commandHighlightLanguage(props.code)} />
        </Caught>
      </div>
      <Show when={clipped() || expanded()}>
        <InlineButton
          class="mt-1"
          tone="muted"
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded() ? "Show less" : "Show more"}
        </InlineButton>
      </Show>
    </div>
  );
}

const FILE_RESULT_FRAME = "rounded-md border border-border/70 bg-muted/45";
const FILE_RESULT_GRID = "grid grid-cols-[auto_minmax(0,1fr)] gap-x-3";
const LINE_NUMBER = "text-right tabular-nums select-none";

// Follows FileToolResultPath in apps/web/src/components/chat/FileToolResult.tsx.
function FileResultPath(props: { path: string; class?: string }) {
  const slash = () => props.path.lastIndexOf("/");
  return (
    <span dir="ltr" class={props.class}>
      <Show when={slash() >= 0}>
        <span class="text-muted-foreground/70">{props.path.slice(0, slash() + 1)}</span>
      </Show>
      <span class="text-foreground/90">{props.path.slice(slash() + 1)}</span>
    </span>
  );
}

function MatchedLine(props: { text: string; matcher: RegExp | undefined }) {
  const parts = () => {
    const { text } = visibleLine(props.text);
    const ranges = matchRanges(props.text, props.matcher);
    return ranges.length === 0
      ? [{ text, highlighted: false }]
      : splitSearchText(text, ranges).map((part) => ({
          text: part.text,
          highlighted: part.highlighted,
        }));
  };
  return (
    <For each={parts()}>
      {(part) =>
        part.highlighted ? (
          <mark class="rounded-xs bg-warning/20 text-foreground">{part.text}</mark>
        ) : (
          part.text
        )
      }
    </For>
  );
}

// Follows FileSearchResults in apps/web/src/components/chat/FileSearchResults.tsx.
function FileSearchResults(props: {
  pattern: string | undefined;
  results: NonNullable<Extract<IWireTurnItem, { type: "file_search" }>["results"]>;
  workspaceRoot: string | undefined;
}) {
  const groups = createMemo(() => {
    // A workspace named demo can give config.py and demo/config.py the same label.
    const labelCounts = new Map<string, number>();
    const grouped = groupFileSearchResults(props.results as never).map((group) => {
      const label = formatWorkspaceRelativePath(group.fileName, props.workspaceRoot);
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
      return { ...group, label };
    });
    return grouped.map((group) => {
      const lines = group.results.filter((result) => result.line !== undefined);
      const notes = group.results.flatMap((result) =>
        result.line === undefined && result.preview?.trim() ? [result.preview.trimEnd()] : [],
      );
      const [firstNote] = notes;
      return {
        fileName: group.fileName,
        path: labelCounts.get(group.label) === 1 ? group.label : group.fileName,
        lines,
        notes,
        inlineNote:
          lines.length === 0 &&
          notes.length === 1 &&
          firstNote !== undefined &&
          !firstNote.includes("\n")
            ? firstNote
            : null,
      };
    });
  });
  const pathsOnly = () =>
    props.results.every((result) => result.line === undefined && !result.preview?.trim());
  const matcher = createMemo(() =>
    patternMatcher(
      props.pattern,
      props.results.flatMap((result) => (result.line === undefined ? [] : [result.preview ?? ""])),
    ),
  );
  return (
    <Show
      when={!pathsOnly()}
      fallback={
        <ul class={`m-0 max-h-96 list-none overflow-y-auto p-0 ${MONO}`}>
          <For each={groups()}>
            {(group) => (
              <li class="wrap-anywhere">
                <FileResultPath path={group.path} />
              </li>
            )}
          </For>
        </ul>
      }
    >
      <div
        class={`max-h-96 divide-y divide-border/60 overflow-y-auto ${FILE_RESULT_FRAME} ${MONO}`}
      >
        <For each={groups()}>
          {(group) => (
            <section class="min-w-0 px-2.5 py-1.5">
              <div class="flex min-w-0 items-baseline gap-2">
                <FileResultPath path={group.path} class="min-w-0 truncate" />
                <Show when={group.lines.length > 1}>
                  <span class="shrink-0 text-muted-foreground/60 tabular-nums">
                    {group.lines.length} matches
                  </span>
                </Show>
                <Show when={group.inlineNote}>
                  {(note) => <span class="shrink-0 text-muted-foreground/70">{note()}</span>}
                </Show>
              </div>
              <Show when={group.lines.length > 0}>
                <div class={`mt-0.5 ${FILE_RESULT_GRID}`}>
                  <For each={group.lines}>
                    {(result) => (
                      <div class="contents">
                        <span class={`${LINE_NUMBER} text-muted-foreground/45`}>{result.line}</span>
                        <span
                          dir="ltr"
                          class="line-clamp-3 break-words whitespace-pre-wrap text-muted-foreground"
                        >
                          <MatchedLine text={result.preview ?? ""} matcher={matcher()} />
                        </span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={group.inlineNote === null && group.notes.length > 0}>
                <pre class="m-0 mt-0.5 break-words whitespace-pre-wrap text-muted-foreground">
                  {group.notes.join("\n")}
                </pre>
              </Show>
            </section>
          )}
        </For>
      </div>
    </Show>
  );
}

// Follows FileReadResult in apps/web/src/components/chat/FileReadResult.tsx.
function FileReadResult(props: { excerpt: FileReadExcerpt; workspaceRoot: string | undefined }) {
  const environment = useProvider(Environment);
  const environmentColorScheme = useSelect(colorScheme, environment);
  const [viewport, setViewport] = createSignal<HTMLDivElement>();
  const [highlighted, setHighlighted] = createSignal<ReadonlyArray<HighlightedChunk>>();
  createEffect(
    () => [viewport(), props.excerpt, environmentColorScheme()] as const,
    ([root, excerpt, scheme]) => {
      setHighlighted(undefined);
      if (root === undefined) return;
      return highlightFileRead({
        root,
        lines: excerpt.lines,
        tokenizer: fileTokenizer(excerpt.path, scheme),
        onChunks: (chunks) => setHighlighted(chunks),
      });
    },
  );
  const chunkStarts = createMemo(() =>
    Array.from(
      { length: Math.ceil(props.excerpt.lines.length / FILE_READ_CHUNK_SIZE) },
      (_, index) => index * FILE_READ_CHUNK_SIZE,
    ),
  );
  const chunkEnd = (start: number) =>
    Math.min(props.excerpt.lines.length, start + FILE_READ_CHUNK_SIZE);
  const lineStart = () => props.excerpt.startLine;
  const lineEnd = () => {
    const start = lineStart();
    return start === null ? null : start + props.excerpt.lines.length - 1;
  };
  const range = () => {
    const start = lineStart();
    const end = lineEnd();
    if (start === null || end === null) return null;
    return start === end
      ? { short: `L${start}`, long: `Line ${start}` }
      : { short: `L${start}-${end}`, long: `Lines ${start}–${end}` };
  };
  return (
    <section class={`${FILE_RESULT_FRAME} ${MONO}`}>
      <div class="flex min-w-0 items-baseline justify-between gap-2 border-b border-border/60 px-2.5 py-1.5">
        <span class="min-w-0 truncate">
          <FileResultPath
            path={formatWorkspaceRelativePath(props.excerpt.path, props.workspaceRoot)}
          />
        </span>
        <Show when={range()}>
          {(held) => (
            <span class="shrink-0 text-muted-foreground tabular-nums">
              <span aria-hidden="true">{held().short}</span>
              <span class="sr-only">{held().long}</span>
            </span>
          )}
        </Show>
      </div>
      <div
        ref={setViewport}
        role="region"
        aria-label="File contents"
        tabindex={0}
        dir="ltr"
        class="max-h-64 cursor-text overflow-auto overscroll-contain rounded-b-md px-2.5 py-1.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <div class={lineStart() === null ? "grid grid-cols-1" : FILE_RESULT_GRID}>
          <For each={chunkStarts()}>
            {(start, chunk) => (
              <div
                {...{ [CHUNK_END_ATTRIBUTE]: chunkEnd(start) }}
                class="col-span-full grid grid-cols-subgrid"
              >
                <For each={props.excerpt.lines.slice(start, chunkEnd(start))}>
                  {(text, index) => (
                    <>
                      <Show when={lineStart()}>
                        {(first) => (
                          <span
                            aria-hidden="true"
                            class={`${LINE_NUMBER} text-muted-foreground/80`}
                          >
                            {first() + start + index()}
                          </span>
                        )}
                      </Show>
                      <code class="block min-h-[1lh] font-mono whitespace-pre-wrap wrap-anywhere text-foreground/90">
                        <Show when={highlighted()?.[chunk()]?.[index()]} fallback={text}>
                          {(tokens) => (
                            <For each={tokens()}>
                              {(token) => (
                                <span style={{ color: token.color }}>{token.content}</span>
                              )}
                            </For>
                          )}
                        </Show>
                      </code>
                    </>
                  )}
                </For>
              </div>
            )}
          </For>
        </div>
      </div>
      <Show when={props.excerpt.note}>
        <p class="m-0 wrap-anywhere whitespace-pre-wrap border-t border-border/60 px-2.5 py-1.5 text-muted-foreground">
          {props.excerpt.note}
        </p>
      </Show>
    </section>
  );
}

interface IOutput {
  Text: string | null;
  Images: ReturnType<typeof turnItemOutputImages>;
  /** The whole item was fetched, so an empty output is final. */
  Fetched: boolean;
}

function OutputImages(props: { output: IOutput }) {
  return (
    <For each={props.output.Images}>
      {(resource) => (
        <ViewedImage resource={resource} fragment="" alt="Tool output image" size="detail" />
      )}
    </For>
  );
}

function Output(props: { output: IOutput; detail: IToolDetail | undefined }) {
  return (
    <Show
      when={props.output.Text}
      fallback={
        <Show
          when={props.detail !== undefined && !props.output.Fetched}
          fallback={
            <Show when={props.output.Fetched && props.output.Images.length === 0}>
              <div class="text-muted-foreground italic">No output.</div>
            </Show>
          }
        >
          <ToolDetailNote detail={props.detail!} />
        </Show>
      }
    >
      {(text) => <StructuredValue value={text()} highlightJson />}
    </Show>
  );
}

function ToolCall(props: {
  args?: unknown;
  toolName: string | null;
  nativeItemRef: Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>["nativeItemRef"];
  output: IOutput;
  detail: IToolDetail | undefined;
}) {
  const call = createMemo(() => toolCallLines({ args: props.args }));
  return (
    <div class={`space-y-1.5 ${MONO}`}>
      <OutputImages output={props.output} />
      <Show when={call().args}>
        {(args) => (
          <div class="text-foreground/85">
            <For each={args()}>
              {(argument) => {
                const language = toolArgumentLanguage(argument, {
                  toolName: props.toolName ?? "",
                  nativeItemRef: props.nativeItemRef,
                });
                return (
                  <div>
                    <span class="text-muted-foreground">{argument.key} </span>
                    {language === null ? (
                      argument.text
                    ) : (
                      <StructuredValue
                        value={argument.text}
                        language={language}
                        inline={argument.inlineJson}
                      />
                    )}
                  </div>
                );
              }}
            </For>
          </div>
        )}
      </Show>
      <Show when={call().argsText}>
        {(text) => <StructuredValue value={text()} highlightJson />}
      </Show>
      <Output output={props.output} detail={props.detail} />
    </div>
  );
}

const webHref = (url: string | undefined) =>
  url !== undefined && /^https?:\/\//iu.test(url) ? url : null;

/**
 * Follows V2ItemInspector in apps/web/src/components/chat/V2ItemInspector.tsx.
 */
export function ToolInspector(props: {
  id: string;
  item: IWireTurnItem;
  detail: IToolDetail | undefined;
  /** The row's command output streams from the server. */
  liveOutput: boolean;
  label: string;
  /** Shows a file change's own edit in the diff panel. */
  onOpenDiff: () => void;
}) {
  const workspaceRoot = useWorkspaceRoot();
  const item = createMemo(() => {
    const fetched = props.detail?.Item;
    return fetched != null && fetched.type === props.item.type ? fetched : props.item;
  });
  const output = createMemo<IOutput>(() => {
    const decoded = item() as unknown as OrchestrationV2TurnItem;
    return {
      Text: turnItemOutputText(decoded),
      Images: turnItemOutputImages(decoded),
      Fetched: item() !== props.item,
    };
  });
  const fileRead = () => toolGroupAction(workLogEntry(props.item)) === "read";
  // Follows FetchedToolOutput in V2ItemInspector.tsx.
  const readResult = (held: Extract<IWireTurnItem, { type: "dynamic_tool" }>) => {
    const excerpt = fileReadExcerpt(held as unknown as OrchestrationV2TurnItem);
    if (excerpt !== null) return { excerpt, missing: null };
    const missing = fileReadNotFoundText(held, output().Text, workspaceRoot());
    return missing === null ? null : { excerpt: null, missing };
  };
  const of = <K extends IWireTurnItem["type"]>(type: K) => {
    const held = item();
    return held.type === type ? (held as Extract<IWireTurnItem, { type: K }>) : undefined;
  };
  return (
    <div class="space-y-2 text-xs">
      <Show when={of("command_execution")}>
        {(held) => (
          <div class="pt-1">
            <ShellCommandBlock
              command={held().input}
              status={
                <Show when={held().exitCode}>
                  {(code) => <span class="shrink-0 font-mono text-destructive">exit {code()}</span>}
                </Show>
              }
            >
              <Show
                when={props.liveOutput}
                fallback={<Output output={output()} detail={props.detail} />}
              >
                <CommandOutput itemId={props.id} />
              </Show>
            </ShellCommandBlock>
          </div>
        )}
      </Show>
      <Show when={of("file_change")}>
        {(held) => {
          const paths = () => fileChangeInspectorPaths(held(), workspaceRoot());
          const counts = () => held().additions !== undefined || held().deletions !== undefined;
          return (
            <div class="space-y-1">
              <Show when={paths().lines.length > 0}>
                <ul class={`m-0 list-none space-y-1 p-0 text-foreground ${MONO}`}>
                  <For each={paths().lines}>{(line) => <li>{line.text}</li>}</For>
                </ul>
              </Show>
              <Show when={!labelNamesFile(props.label, paths().filePath ?? "") && paths().filePath}>
                {(filePath) => (
                  <div class={`wrap-anywhere text-foreground ${MONO}`}>{filePath()}</div>
                )}
              </Show>
              <div class="flex items-center gap-2">
                <Show when={counts()}>
                  <span>
                    <span class={ADDED_TEXT}>+{formatDiffCount(held().additions ?? 0)}</span>{" "}
                    <span class={REMOVED_TEXT}>-{formatDiffCount(held().deletions ?? 0)}</span>
                  </span>
                </Show>
                <Button size="xs" variant="outline" onClick={() => props.onOpenDiff()}>
                  Open diff
                </Button>
              </div>
              <Show when={held().status === "failed" && held().diffStr?.trim()}>
                <StructuredValue value={held().diffStr} />
              </Show>
            </div>
          );
        }}
      </Show>
      <Show when={of("file_search")}>
        {(held) => (
          <>
            <Show when={fileSearchInspectorShowsPattern(held())}>
              <div class={`text-foreground/85 ${MONO}`}>{held().pattern}</div>
            </Show>
            <Show
              when={fileSearchFailureText(held() as never)}
              fallback={
                <Show when={(held().results ?? []).length > 0}>
                  <FileSearchResults
                    pattern={held().pattern}
                    results={held().results!}
                    workspaceRoot={workspaceRoot()}
                  />
                </Show>
              }
            >
              {(failure) => (
                <pre class={`m-0 max-h-80 overflow-auto text-destructive ${MONO}`}>{failure()}</pre>
              )}
            </Show>
          </>
        )}
      </Show>
      <Show when={of("web_search")}>
        {(held) => (
          <>
            <Show when={(held().patterns ?? []).length > 0}>
              <div class={`text-foreground/85 ${MONO}`}>{held().patterns!.join("\n")}</div>
            </Show>
            <Show when={(held().results ?? []).length > 0}>
              <ul class="m-0 list-none space-y-1.5 p-0">
                <For each={held().results}>
                  {(result) => (
                    <li>
                      <Show
                        when={webHref(result.url)}
                        fallback={
                          <p class="m-0 font-medium text-foreground">
                            {result.title ?? result.url ?? "Search result"}
                          </p>
                        }
                      >
                        {(href) => (
                          <a
                            href={href()}
                            target="_blank"
                            rel="noreferrer"
                            class="inline-flex items-center gap-1 font-medium text-foreground hover:underline [&_svg]:size-3"
                          >
                            {result.title ?? result.url}
                            <ExternalLink />
                          </a>
                        )}
                      </Show>
                      <Show when={result.snippet}>
                        <p class="m-0 text-muted-foreground">{result.snippet}</p>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </>
        )}
      </Show>
      <Show when={of("dynamic_tool")}>
        {(held) => (
          <Show
            when={fileRead() && output().Images.length === 0 ? readResult(held()) : null}
            fallback={
              <ToolCall
                toolName={held().toolName}
                nativeItemRef={held().nativeItemRef}
                args={held().input}
                output={output()}
                detail={props.detail}
              />
            }
          >
            {(result) => (
              <Show
                when={result().excerpt}
                fallback={
                  <p class={`m-0 wrap-anywhere text-destructive ${MONO}`}>{result().missing}</p>
                }
              >
                {(excerpt) => (
                  <FileReadResult excerpt={excerpt()} workspaceRoot={workspaceRoot()} />
                )}
              </Show>
            )}
          </Show>
        )}
      </Show>
      <Show when={of("approval_request")}>
        {(held) => <StructuredValue value={held().prompt} />}
      </Show>
      <Show when={of("user_input_request")}>
        {(held) => (
          <Show
            when={answeredQuestions(held())}
            fallback={
              <StructuredValue
                value={held()
                  .questions.map((question) =>
                    [
                      question.question,
                      ...question.options.map((option) => `• ${option.label}`),
                    ].join("\n"),
                  )
                  .join("\n\n")}
              />
            }
          >
            {(answered) => (
              <div class="space-y-2">
                <For each={answered().Entries}>
                  {(entry) => (
                    <div class="space-y-1">
                      <Show when={entry.Question}>
                        <p class="m-0 text-sm whitespace-pre-wrap text-muted-foreground">
                          {entry.Question}
                        </p>
                      </Show>
                      <Show when={entry.Text}>
                        <p class="m-0 ms-3 text-sm whitespace-pre-wrap text-muted-foreground">
                          {entry.Text}
                        </p>
                      </Show>
                      <Show when={entry.Files.length > 0}>
                        <div class="ms-3 flex flex-wrap gap-2">
                          <For each={entry.Files}>{(file) => <AnsweredFile file={file} />}</For>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            )}
          </Show>
        )}
      </Show>
    </div>
  );
}
