// Follows PullRequestMarkdown.tsx and PullRequestCommentBody.tsx in
// apps/web/src/components/pullRequest.
import type { PullRequestBodySegment } from "@t3tools/client-runtime/pull-request-markdown";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
  useContext,
} from "solid-js";
import { useDispatch } from "treflex-solid";

import { ExternalLink, Paperclip } from "./icons";
import { HostMedia, Markdown } from "./Markdown";
import { type IMarkdownTaskRef, withMarkdownTaskChecked } from "./markdownTasks";
import { type IPullRequestPanel, setSectionOpen } from "./PullRequest";
import { bodySegments, type IHostMarkdown } from "./pullRequestMarkdown";
import { Threadless } from "./PullRequestParts";
import { Button } from "./ui/Button";
import { cleanupRef } from "./ui/cleanupRef";

type IAttachment = Extract<PullRequestBodySegment, { kind: "attachment" }>;

const hostOf = (url: string): string => {
  const media = sourceControlClients.mediaUrl(url);
  return media?.definition.label ?? new URL(url).hostname;
};

const AttachmentLink = (props: { attachment: IAttachment }) => (
  <a
    href={props.attachment.url}
    target="_blank"
    rel="noopener"
    class="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm hover:bg-muted/60"
  >
    <Paperclip aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground" />
    <span class="min-w-0 flex-1 truncate">
      {props.attachment.label ?? `Open attachment on ${hostOf(props.attachment.url)}`}
    </span>
    <ExternalLink aria-hidden="true" class="size-3 shrink-0 text-muted-foreground" />
  </a>
);

const HostText = (props: {
  text: string;
  host: IHostMarkdown;
  onTask?: Parameters<typeof Markdown>[0]["onTask"];
}) => (
  <Markdown
    text={props.text}
    fromUser={false}
    host={props.host}
    onTask={props.onTask}
    threadless={useContext(Threadless)}
  />
);

function Attachment(props: { attachment: IAttachment; host: IHostMarkdown }) {
  const label = () => (props.attachment.label ?? "").replace(/[[\]\\]/gu, "");
  return (
    <Show
      when={sourceControlClients.mediaUrl(props.attachment.url) !== null}
      fallback={
        <Show
          when={props.attachment.media !== "unknown"}
          fallback={<AttachmentLink attachment={props.attachment} />}
        >
          <HostText text={`![${label()}](<${props.attachment.url}>)`} host={props.host} />
        </Show>
      }
    >
      <HostMedia
        url={props.attachment.url}
        kind={props.attachment.media}
        alt={props.attachment.label ?? ""}
        page={props.host}
        standalone
        fallback={<AttachmentLink attachment={props.attachment} />}
      />
    </Show>
  );
}

/** Told where in the whole text a ticked box's marker is. */
type IOnTask = (marker: number, checked: boolean) => void;

function Segments(props: {
  segments: ReadonlyArray<PullRequestBodySegment>;
  host: IHostMarkdown;
  onTask: IOnTask | undefined;
}) {
  const tick = (
    { text, sourceOffset }: Extract<PullRequestBodySegment, { kind: "markdown" }>,
    task: IMarkdownTaskRef,
    checked: boolean,
  ): boolean => {
    const next = withMarkdownTaskChecked(text, task, checked, (held) => held);
    if (next === null) return false;
    let changed = 0;
    while (next[changed] === text[changed]) changed += 1;
    props.onTask?.(sourceOffset + changed - 1, checked);
    return true;
  };
  const held = <K extends PullRequestBodySegment["kind"]>(
    segment: PullRequestBodySegment,
    kind: K,
  ) => (segment.kind === kind ? (segment as Extract<PullRequestBodySegment, { kind: K }>) : null);
  return (
    <For each={props.segments} keyed={(segment) => segment.id}>
      {(segment) => (
        <Switch>
          <Match when={held(segment(), "markdown")}>
            {(markdown) => (
              <HostText
                text={markdown().text}
                host={props.host}
                onTask={
                  props.onTask === undefined
                    ? undefined
                    : (task, checked) => tick(markdown(), task, checked)
                }
              />
            )}
          </Match>
          <Match when={held(segment(), "attachment")}>
            {(attachment) => (
              <Show when={attachment().url} keyed>
                <Attachment attachment={attachment()} host={props.host} />
              </Show>
            )}
          </Match>
          <Match when={held(segment(), "table")}>
            {(table) => (
              <div class="space-y-3">
                <For each={table().rows}>
                  {(row) => (
                    <div
                      class="grid gap-3"
                      style={{ "grid-template-columns": `repeat(${row.length}, minmax(0, 1fr))` }}
                    >
                      <For each={row}>
                        {(cell) => (
                          <div class={`min-w-0 space-y-3 ${cell.header ? "font-medium" : ""}`}>
                            <Segments
                              segments={cell.segments}
                              host={props.host}
                              onTask={props.onTask}
                            />
                          </div>
                        )}
                      </For>
                    </div>
                  )}
                </For>
              </div>
            )}
          </Match>
        </Switch>
      )}
    </For>
  );
}

/** Text from a pull request, as its host shows it. */
export function PullRequestMarkdown(props: {
  text: string;
  host: IHostMarkdown;
  /** Makes its checkboxes work. */
  onTask?: IOnTask | undefined;
}) {
  const segments = createMemo(() => bodySegments(props.text));
  return (
    <div class="host-markdown min-w-0 space-y-3">
      <Show
        when={props.onTask}
        fallback={<Segments segments={segments()} host={props.host} onTask={undefined} />}
      >
        <Segments
          segments={segments()}
          host={props.host}
          onTask={(marker, checked) => props.onTask?.(marker, checked)}
        />
      </Show>
    </div>
  );
}

const CLIPPED_HEIGHT = 240;

/** A comment's text, cut short when it's long until it's opened or something in it takes focus. */
export function CommentBody(props: {
  panel: IPullRequestPanel;
  id: string;
  text: string;
  host: IHostMarkdown;
}) {
  const dispatch = useDispatch();
  const name = () => `full:${props.id}`;
  const expanded = () => props.panel.Opened[name()] === true;
  const setExpanded = (open: boolean) => {
    if (open !== expanded()) void dispatch(setSectionOpen, props.panel.$Id, name(), open);
  };
  const [overflowing, setOverflowing] = createSignal(false);
  const [clip, setClip] = createSignal<HTMLDivElement>();
  const id = createUniqueId();
  const measure = cleanupRef((element: HTMLDivElement) => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setOverflowing(entry.contentRect.height > CLIPPED_HEIGHT);
    });
    observer.observe(element);
    return () => observer.disconnect();
  });
  return (
    <div class="min-w-0">
      <div
        ref={setClip}
        id={id}
        class={`relative ${expanded() ? "" : "max-h-[240px] overflow-hidden"}`}
        onFocusIn={() => {
          if (overflowing()) setExpanded(true);
        }}
      >
        <div ref={measure}>
          <PullRequestMarkdown text={props.text} host={props.host} />
        </div>
        <Show when={overflowing() && !expanded()}>
          <div
            aria-hidden="true"
            class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-background to-transparent"
          />
        </Show>
      </div>
      <Show when={overflowing()}>
        <Button
          size="xs"
          variant="ghost-muted"
          class="mt-2"
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={id}
          onClick={() => {
            if (expanded()) clip()?.scrollIntoView({ block: "nearest" });
            setExpanded(!expanded());
          }}
        >
          {expanded() ? "Show less" : "Show full comment"}
        </Button>
      </Show>
    </div>
  );
}
