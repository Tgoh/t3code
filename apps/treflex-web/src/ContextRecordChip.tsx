import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts";
import type {
  AssetResource,
  ElementContextDetails,
  ElementContextRecord,
  EnvironmentContextRecord,
  KnownComposerContextRecord,
  PreviewAnnotationContextRecord,
  PullRequestContextMetadata,
  ResponseContextRecord,
  TerminalContextRecord,
  ThreadContextRecord,
} from "@t3tools/contracts";
import { fileDisplayName } from "@t3tools/shared/path";
import {
  formatReviewCommentFence as fencedCode,
  isFileQuoteReviewComment,
} from "@t3tools/shared/reviewCommentFormat";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { createProvider, useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import {
  ChipPopover,
  CONTEXT_CHIP,
  CONTEXT_CHIP_LABEL,
  SkillChip,
  useAttachmentPreview,
  useOpenInPanel,
} from "./ContextChip";
import type { IContextRecord } from "./contextRecords";
import Environment from "./Environment";
import { FileTip } from "./FileTip";
import { useOffered } from "./FolderCatalog";
import {
  CircleDashed,
  Image,
  MessageCircle,
  Monitor,
  MousePointerClick,
  Paperclip,
  Quote,
  Terminal,
} from "./icons";
import { ImageDialog, MediaDialog } from "./ImageDialog";
import type { IWireAttachment } from "./Infrastructure/commandEffects";
import { machineName } from "./MaintenancePage";
import { Markdown, ThreadChip, useThreadTitle } from "./Markdown";
import { EMPTY_MEDIA_URL, type IMediaUrl, loadMediaUrl, mediaFailed } from "./markdownImage";
import { PathIcon } from "./PathIcon";
import { useOpenPullRequestLink } from "./pullRequestLinks";
import { PullRequestGlyph, pullRequestLook } from "./pullRequestLook";
import { kindOf, ReviewCommentCard } from "./ReviewComment";
import { useShowReply } from "./showReply";
import { MachineIcon } from "./ThreadCard";
import ThreadSession, { fileSearchRoot } from "./ThreadSession";
import { Presence } from "./ui/Presence";
import { hoverCard } from "./ui/Tooltip";
import { isSound, recordThreadTarget } from "./userMessage";

type IRecordOf<Kind extends KnownComposerContextRecord["kind"]> = Extract<
  KnownComposerContextRecord,
  { kind: Kind }
>;

// A record of a known kind always decodes to that kind's shape: the server drops one that doesn't.
const asKind = <Kind extends KnownComposerContextRecord["kind"]>(
  record: IContextRecord | undefined,
  kind: Kind,
) => (record?.kind === kind ? (record as unknown as IRecordOf<Kind>) : undefined);

// The first button's tip would cover the card.
const cardFocus = () => null;

const CARD = "max-w-full overflow-hidden rounded-lg border border-border/70 bg-background/70";
const HEADER = "border-b border-border/70 px-3 py-2";

// Follows ComposerMentionNodeView in apps/web/src/components/ComposerPromptEditorTiptap.tsx.
export function PathChip(props: { path: string; label?: string; copy?: string | undefined }) {
  const root = useSelect(fileSearchRoot, useProvider(ThreadSession));
  const openInPanel = useOpenInPanel();
  return (
    <button
      type="button"
      class={`${CONTEXT_CHIP} text-(--file-link)`}
      dir="ltr"
      aria-label={`Preview ${props.path}`}
      ref={hoverCard(FileTip, {
        get path() {
          return props.path;
        },
        get cwd() {
          return root() ?? undefined;
        },
        get label() {
          return props.path;
        },
      })}
      data-tip={props.path}
      data-tip-variant="code"
      data-markdown-copy={props.copy}
      onClick={() => openInPanel(props.path, null)}
    >
      <PathIcon path={props.path} cwd={root() ?? undefined} class="" />
      <span class={CONTEXT_CHIP_LABEL}>{props.label ?? fileDisplayName(props.path)}</span>
    </button>
  );
}

// Follows UnresolvedChip in apps/web/src/components/contextChipParts.tsx.
function UnresolvedChip(props: { label: string; copy?: string | undefined }) {
  return (
    <span
      class={`${CONTEXT_CHIP} cursor-default`}
      role="img"
      aria-label={`Unavailable context, ${props.label}`}
      data-state="unresolved"
      data-tip={
        props.copy === undefined
          ? "This context is no longer available. Remove it or attach it again."
          : "This context is no longer available."
      }
      data-markdown-copy={props.copy}
    >
      <CircleDashed />
      <span class={CONTEXT_CHIP_LABEL}>{props.label}</span>
    </span>
  );
}

// Follows apps/web/src/components/chat/TerminalContextInlineChip.tsx.
function TerminalChip(props: { record: TerminalContextRecord; copy?: string | undefined }) {
  const single = () => props.record.lineStart === props.record.lineEnd;
  const label = () =>
    single()
      ? `${props.record.terminalLabel} line ${props.record.lineStart}`
      : `${props.record.terminalLabel} lines ${props.record.lineStart}-${props.record.lineEnd}`;
  return (
    <Show
      when={props.record.text !== ""}
      fallback={
        <span
          class={`${CONTEXT_CHIP} cursor-default text-destructive`}
          role="img"
          aria-label={`Terminal excerpt, ${label()}, expired`}
          data-state="invalid"
          data-tip={`Terminal context expired. Remove and re-add ${label()} to include it in your message.`}
          data-markdown-copy={props.copy}
        >
          <Terminal />
          <span class={CONTEXT_CHIP_LABEL}>{label()}</span>
        </span>
      }
    >
      <ChipPopover
        color="var(--terminal-link)"
        icon={<Terminal />}
        label={label()}
        kind="Terminal excerpt"
        copy={props.copy}
        initialFocus={cardFocus}
      >
        {() => (
          <div class={CARD}>
            <div class={`${HEADER} flex items-center gap-2`}>
              <Terminal class="size-4 shrink-0 text-success" />
              <span class="min-w-0 truncate text-sm font-medium">{props.record.terminalLabel}</span>
              <span class="ml-auto shrink-0 text-xs text-secondary-label">
                {single()
                  ? `Line ${props.record.lineStart}`
                  : `Lines ${props.record.lineStart}–${props.record.lineEnd}`}
              </span>
            </div>
            <pre
              class="m-0 max-h-80 overflow-auto bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre text-foreground outline-none [tab-size:4] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              aria-label="Captured terminal output"
              tabindex={0}
            >
              {props.record.text}
            </pre>
          </div>
        )}
      </ChipPopover>
    </Show>
  );
}

function ElementName(props: { element: ElementContextDetails }) {
  const source = () => {
    const held = props.element.source;
    if (!held?.fileName) return null;
    return held.lineNumber === null ? held.fileName : `${held.fileName}:${held.lineNumber}`;
  };
  return (
    <div class="flex min-w-0 items-center gap-2 text-xs">
      <code class="min-w-0 truncate">{props.element.selector || `<${props.element.tagName}>`}</code>
      <Show when={source()}>
        {(at) => (
          <span class="ml-auto max-w-1/2 shrink-0 truncate text-secondary-label" data-tip={at()}>
            {at()}
          </span>
        )}
      </Show>
    </div>
  );
}

// Follows UserMessageElementDetails in apps/web/src/components/chat/UserMessageContextChips.tsx.
function ElementCard(props: { record: ElementContextRecord }) {
  return (
    <div class={CARD}>
      <div class={HEADER}>
        <div class="truncate text-xs font-medium" dir="auto">
          {props.record.pageTitle?.trim() || props.record.pageUrl}
        </div>
        <div class="mt-0.5 truncate text-3xs text-secondary-label">{props.record.pageUrl}</div>
      </div>
      <div class="space-y-2 px-3 py-2.5 text-sm">
        <ElementName element={props.record} />
        <Show when={props.record.htmlPreview.trim()}>
          <Markdown text={fencedCode("html", props.record.htmlPreview)} fromUser={false} />
        </Show>
        <Show when={props.record.styles.trim()}>
          <Markdown text={fencedCode("css", props.record.styles)} fromUser={false} />
        </Show>
      </div>
    </div>
  );
}

const AttachmentUrl = createProvider<IMediaUrl>("ContextAttachmentUrl", { component: true });

function useAttachmentUrl(attachmentId: string) {
  const environmentState = useEntity(useProvider(Environment));
  const local = useProvider(AttachmentUrl, () => ({ ...EMPTY_MEDIA_URL }));
  const localState = useEntity(local);
  const dispatch = useDispatch();
  const resource: AssetResource = { _tag: "attachment", attachmentId };
  onSettled(() => {
    dispatch(loadMediaUrl, local, untrack(environmentState).EnvironmentId, resource);
  });
  return {
    url: () => (localState().Failed ? null : localState().Url),
    failed: () => localState().Failed,
    onError: () => dispatch(mediaFailed, local, environmentState().EnvironmentId, resource),
  };
}

function NoScreenshot() {
  return (
    <div class={`${HEADER} bg-muted/40 text-xs text-secondary-label`}>Screenshot unavailable</div>
  );
}

function Screenshot(props: { attachmentId: string }) {
  const image = useAttachmentUrl(untrack(() => props.attachmentId));
  const [expanded, setExpanded] = createSignal(false);
  return (
    <Show when={!image.failed()} fallback={<NoScreenshot />}>
      <button
        type="button"
        class="block h-64 w-full cursor-zoom-in overflow-hidden border-0 border-b border-border/70 bg-muted p-0"
        aria-label="Preview screenshot"
        disabled={image.url() === null}
        onClick={() => setExpanded(true)}
      >
        <Show when={image.url()}>
          {(url) => (
            <img
              src={url()}
              alt="Annotated preview crop"
              class="size-full object-contain"
              onError={() => void image.onError()}
            />
          )}
        </Show>
      </button>
      <Presence when={expanded() && image.url()}>
        {(url) => (
          <ImageDialog
            src={url()}
            alt="Annotated preview crop"
            onClose={() => setExpanded(false)}
          />
        )}
      </Presence>
    </Show>
  );
}

// Follows UserMessagePreviewAnnotationDetails in
// apps/web/src/components/chat/UserMessageContextChips.tsx.
function AnnotationCard(props: {
  record: PreviewAnnotationContextRecord;
  screenshotId: string | undefined;
}) {
  const changes = () => props.record.styleChanges.length;
  return (
    <div class={CARD}>
      <Show when={props.screenshotId} keyed fallback={<NoScreenshot />}>
        {(id: string) => <Screenshot attachmentId={id} />}
      </Show>
      <div class="min-w-0 px-3 py-2.5">
        <div class="text-xs font-medium wrap-anywhere" dir="auto">
          {props.record.pageTitle?.trim() || props.record.pageUrl || "Preview annotation"}
        </div>
        <Show when={props.record.comment}>
          <div class="mt-1 text-sm wrap-break-word whitespace-pre-wrap" dir="auto">
            {props.record.comment}
          </div>
        </Show>
        <div class="mt-1 text-3xs text-secondary-label">
          {[
            props.record.targetSummary,
            changes() === 0 ? "" : `${changes()} style ${changes() === 1 ? "change" : "changes"}`,
          ]
            .filter(Boolean)
            .join(", ")}
        </div>
        <Show when={props.record.elements?.length}>
          <div class="mt-2 space-y-2 border-t border-border/60 pt-2">
            <For each={props.record.elements}>
              {(element) => (
                <div class="min-w-0">
                  <ElementName element={element} />
                  <Show when={element.htmlPreview.trim()}>
                    {(html) => (
                      <pre class="m-0 mt-1 max-h-24 overflow-auto rounded bg-muted/60 px-2 py-1.5 text-3xs leading-relaxed whitespace-pre-wrap">
                        {html()}
                      </pre>
                    )}
                  </Show>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}

const PR_COLOR = {
  unknown: "currentColor",
  open: "var(--terminal-link)",
  draft: "var(--muted-foreground)",
  merged: "var(--comment-link)",
  closed: "var(--pr-closed-link)",
};

// Follows PullRequestChip in apps/web/src/components/contextChipParts.tsx.
function PullRequestChip(props: {
  metadata: PullRequestContextMetadata;
  copy?: string | undefined;
}) {
  const look = () => pullRequestLook(props.metadata);
  const term = () =>
    (
      sourceControlClients.findByChangeRequestUrl(props.metadata.url) ??
      sourceControlClients.get(undefined)
    ).changeRequest.singular;
  const url = () => (/^https?:\/\//i.test(props.metadata.url) ? props.metadata.url : undefined);
  const openLink = useOpenPullRequestLink();
  return (
    <button
      type="button"
      class={CONTEXT_CHIP}
      style={{ color: PR_COLOR[look()] }}
      aria-label={`Open ${look()} ${term()} #${props.metadata.number}: ${props.metadata.title}`}
      data-tip={`${props.metadata.title}\n${props.metadata.headBranch} → ${props.metadata.baseBranch}`}
      data-markdown-copy={props.copy}
      onClick={(event) => {
        const address = url();
        if (address === undefined || openLink(event, address)) return;
        window.open(address, "_blank", "noopener,noreferrer");
      }}
    >
      <PullRequestGlyph look={look()} />
      <span class={CONTEXT_CHIP_LABEL}>#{props.metadata.number}</span>
    </button>
  );
}

function RecordedThreadChip(props: { record: ThreadContextRecord }) {
  const environmentState = useEntity(useProvider(Environment));
  const title = useThreadTitle();
  const target = createMemo(() =>
    recordThreadTarget(props.record, environmentState().EnvironmentId, title),
  );
  return <ThreadChip target={target()} />;
}

function RecordedSkillChip(props: { record: IRecordOf<"skill"> }) {
  const offered = useOffered();
  return (
    <SkillChip
      name={props.record.name}
      skill={offered().Skills.find((skill) => skill.name === props.record.name)}
      label={props.record.label}
    />
  );
}

// Follows apps/web/src/components/EnvironmentContextChip.tsx.
function MachineChip(props: { record: EnvironmentContextRecord; copy?: string | undefined }) {
  const environmentState = useEntity(useProvider(Environment));
  const here = () => props.record.environmentId === environmentState().EnvironmentId;
  const label = () => (here() ? machineName(environmentState()) : "") || props.record.label;
  return (
    <span
      class={`${CONTEXT_CHIP} cursor-default text-(--machine-link)`}
      role="img"
      aria-label={`Machine, ${label()}`}
      data-tip={here() ? "T3 Code environment" : "Machine not in this app"}
      data-markdown-copy={props.copy}
    >
      <Show when={here()} fallback={<Monitor />}>
        <MachineIcon kind={resolveEnvironmentMachineKind(environmentState().Replica.Config)} />
      </Show>
      <span class={CONTEXT_CHIP_LABEL}>{label()}</span>
    </span>
  );
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

function ResponseQuote(props: { record: ResponseContextRecord }) {
  const title = () => props.record.subagents?.map((subagent) => subagent.title).join(", ");
  return (
    <>
      <Show when={title()}>
        {(held) => (
          <span class="block truncate text-xs font-medium text-foreground/80" dir="auto">
            {held()}
          </span>
        )}
      </Show>
      <span class="line-clamp-2" dir="auto">
        {flat(props.record.citation.text)}
      </span>
    </>
  );
}

// Follows ResponseReplyCard in apps/web/src/components/chat/AssistantCitationChip.tsx.
/** The response a message replies to: a card in a sent message, and a chip in the draft. */
function ResponseChip(props: { record: ResponseContextRecord; copy?: string | undefined }) {
  const showReply = useShowReply();
  return (
    <Show
      when={props.copy}
      fallback={
        <ChipPopover
          color="currentColor"
          icon={<Quote />}
          label={props.record.label}
          kind="Response"
          initialFocus={cardFocus}
        >
          {() => (
            <div class="p-1 text-sm">
              <ResponseQuote record={props.record} />
            </div>
          )}
        </ChipPopover>
      }
    >
      {(copy) => (
        <button
          type="button"
          class="mt-[0.65rem] mb-[0.65rem] block w-full min-w-0 cursor-pointer rounded-lg bg-black/10 px-2.5 py-1.5 text-start text-sm wrap-break-word text-muted-foreground first:mt-0 hover:bg-black/14 focus-visible:outline-2 focus-visible:outline-ring dark:bg-black/35 dark:hover:bg-black/50"
          aria-label={`Go to the response this replies to: ${props.record.label}`}
          data-markdown-copy={copy()}
          onClick={() => showReply(props.record)}
        >
          <ResponseQuote record={props.record} />
        </button>
      )}
    </Show>
  );
}

function ImageOverlay(props: { file: IWireAttachment; onClose: () => void }) {
  const image = useAttachmentUrl(untrack(() => props.file.id));
  return (
    <MediaDialog
      items={[
        {
          Kind: "image",
          Name: props.file.name,
          Src: image.url(),
          Failed: image.failed(),
          MimeType: props.file.mimeType,
          Source: { Resource: { _tag: "attachment", attachmentId: props.file.id } },
          Attach: true,
          SourceError: () => void image.onError(),
        },
      ]}
      onClose={props.onClose}
    />
  );
}

// Follows ImageChipButton and FileChip in apps/web/src/components/contextChipParts.tsx.
/** Where an attachment was put in the text; the file itself shows with the message. */
function AttachmentChip(props: { file: IWireAttachment; copy?: string | undefined }) {
  const openPreview = useAttachmentPreview();
  const [expanded, setExpanded] = createSignal(false);
  const image = () => props.file.type === "image";
  return (
    <>
      <button
        type="button"
        class={CONTEXT_CHIP}
        aria-label={`${image() ? "Image" : "File"} attachment, ${props.file.name}`}
        data-tip={props.file.name}
        data-markdown-copy={props.copy}
        onClick={() => (image() ? setExpanded(true) : openPreview(props.file))}
      >
        <Show when={image()} fallback={<Paperclip />}>
          <Image />
        </Show>
        <span class={CONTEXT_CHIP_LABEL}>{props.file.name}</span>
      </button>
      <Presence when={expanded()}>
        {() => <ImageOverlay file={props.file} onClose={() => setExpanded(false)} />}
      </Presence>
    </>
  );
}

// Follows apps/web/src/components/composerContextPresentation.tsx for a draft, and
// apps/web/src/components/chat/UserMessageContextChips.tsx for a sent message.
/** A context reference in a message: a chip that shows what it stands for. */
export function ContextRecordChip(props: {
  /** The name in the message's text. A comment shows its record's, which follows its lines. */
  label: string;
  kind: string;
  record: IContextRecord | undefined;
  /** The sent message's own files, which a reference to an image or a file names one of. */
  attachments?: ReadonlyArray<IWireAttachment>;
  /** The sent message's records, where an annotation's screenshot is. */
  records?: ReadonlyArray<IContextRecord>;
  /** The names of the draft's files, which hold no record of the reference to them. */
  heldNames?: ReadonlyArray<string>;
  /** The reference as text, for a sent message; without it the chip is in a draft. */
  copy?: string | undefined;
}) {
  const named = () => props.kind === "image" || props.kind === "file";
  const file = () => {
    const record = asKind(props.record, "image") ?? asKind(props.record, "file");
    return record === undefined
      ? undefined
      : props.attachments?.find((held) => held.id === record.attachmentId);
  };
  // Its player in the message stands for it.
  const soundFile = () => {
    const held = file();
    return held !== undefined && isSound(held);
  };
  const screenshot = (annotation: PreviewAnnotationContextRecord) => {
    const image = asKind(
      props.records?.find((record) => record.contextId === annotation.screenshotContextId),
      "image",
    );
    return props.attachments?.find((held) => held.id === image?.attachmentId)?.id;
  };
  const review = () => asKind(props.record, "review-comment");
  const copied = (chip: JSX.Element) => <span data-markdown-copy={props.copy}>{chip}</span>;
  return (
    <Switch fallback={<UnresolvedChip label={props.label} copy={props.copy} />}>
      <Match when={asKind(props.record, "terminal")}>
        {(record) => <TerminalChip record={record()} copy={props.copy} />}
      </Match>
      <Match when={asKind(props.record, "element")}>
        {(record) => (
          <ChipPopover
            color="var(--element-link)"
            icon={<MousePointerClick />}
            label={props.label}
            kind="Browser element"
            copy={props.copy}
            initialFocus={cardFocus}
          >
            {() => <ElementCard record={record()} />}
          </ChipPopover>
        )}
      </Match>
      <Match when={asKind(props.record, "preview-annotation")}>
        {(record) => (
          <ChipPopover
            color="var(--element-link)"
            icon={<MousePointerClick />}
            label={props.label}
            kind="Preview annotation"
            copy={props.copy}
            initialFocus={cardFocus}
          >
            {() => <AnnotationCard record={record()} screenshotId={screenshot(record())} />}
          </ChipPopover>
        )}
      </Match>
      <Match when={review()?.pullRequest}>
        {(metadata) => <PullRequestChip metadata={metadata()} copy={props.copy} />}
      </Match>
      <Match when={review()}>
        {(record) => (
          <ChipPopover
            color="var(--comment-link)"
            icon={isFileQuoteReviewComment(record()) ? <Quote /> : <MessageCircle />}
            label={record().label}
            kind={kindOf(record())}
            copy={props.copy}
            initialFocus={cardFocus}
          >
            {() => <ReviewCommentCard comment={record()} />}
          </ChipPopover>
        )}
      </Match>
      <Match when={asKind(props.record, "mention")}>
        {(record) => <PathChip path={record().path} label={props.label} copy={props.copy} />}
      </Match>
      <Match when={asKind(props.record, "skill")}>
        {(record) => copied(<RecordedSkillChip record={record()} />)}
      </Match>
      <Match when={asKind(props.record, "thread")}>
        {(record) => copied(<RecordedThreadChip record={record()} />)}
      </Match>
      <Match when={asKind(props.record, "environment")}>
        {(record) => <MachineChip record={record()} copy={props.copy} />}
      </Match>
      <Match when={asKind(props.record, "response")}>
        {(record) => <ResponseChip record={record()} copy={props.copy} />}
      </Match>
      <Match when={props.copy !== undefined && soundFile()}>{null}</Match>
      <Match when={file()}>{(held) => <AttachmentChip file={held()} copy={props.copy} />}</Match>
      <Match when={named() && props.heldNames?.includes(props.label)}>
        <span class={`${CONTEXT_CHIP} cursor-default`}>
          <Show when={props.kind === "image"} fallback={<Paperclip />}>
            <Image />
          </Show>
          <span class={CONTEXT_CHIP_LABEL}>{props.label}</span>
        </span>
      </Match>
    </Switch>
  );
}
