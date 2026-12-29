import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  type AssetResource,
  AuthTerminalOperateScope,
  sessionGrantsScope,
  SOURCE_CONTROL_MEDIA_ASSET,
} from "@t3tools/contracts";
import { parseComposerContextHref } from "@t3tools/shared/composerContextReferences";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { isWebUrl } from "@t3tools/shared/url";
import type { Token, Tokens } from "marked";
import {
  type Component,
  createContext,
  createMemo,
  createSignal,
  createEffect,
  For,
  lazy,
  Loading,
  Match,
  onSettled,
  Show,
  Switch,
  untrack,
  useContext,
} from "solid-js";
import { Dynamic, type JSX } from "@solidjs/web";
import { useDispatch, useProvider, useEntity, useSelect, createProvider } from "treflex-solid";

import { AudioChip } from "./AudioChip";
import { ProjectBadge } from "./brand";
import {
  cachedHighlight,
  fenceOf,
  highlight,
  type IFence,
  isPlainLanguage,
  isSettled,
  runnableCommand,
} from "./codeHighlight";
import { PathIcon } from "./PathIcon";
import { ensureFileIconSprite, fileIconFor, hasSpecificIcon, languageFileName } from "./fileIcons";
import {
  chipLabel,
  chipPanelPath,
  editorTarget,
  fileChipAction,
  fileChipCopy,
  fileChipMenu,
  fileLinkFromCode,
  fileLinkFromHref,
  fileLinkFromProse,
  fileLinkPathsKey,
  fileLinkSource,
  type IFileChipMenuItem,
  type IFileLink,
  type IFileLinkHost,
  isEditorLinkHref,
  labelNamesFile,
  parentSuffixes,
  prosePathParts,
} from "./fileLinks";
import { useFileLinkPlace } from "./filePlace";
import { draftFileResource } from "./filePreview";
import { copyPendingText } from "./clipboard";
import { useFileDownload } from "./fileDownload";
import { FileTip } from "./FileTip";
import { linkedFilePath } from "./Files";
import { contextMenuPoint, openContextMenuFromKeyboard } from "./contextMenuKey";
import { MentionText, SecretChip, useOpenFile, useOpenInPanel } from "./ContextChip";
import { ContextRecordChip } from "./ContextRecordChip";
import { sentRecord } from "./contextRecords";
import { CopyButton } from "./CopyButton";
import { openInEditorLabel, revealLabel } from "./editors";
import { RawHtml, TableCopyMenu, TableScroller } from "./TableCopy";
import Environment from "./Environment";
import {
  Code,
  Code2,
  Eye,
  Folder,
  MessagesSquare,
  Play,
  RotateCw,
  TriangleAlert,
  Workflow,
  WrapText,
} from "./icons";
import { MediaDialog, OpenOriginal, useGallery } from "./ImageDialog";
import type { IAssetUrl } from "./Infrastructure/commandEffects";
import { type ILinkMenu, LinkMenu } from "./LinkMenu";
import { useLinkedThread } from "./linkedThread";
import { headingTokens, openMessageFragment } from "./markdownAnchors";
import {
  type IFootnoteBack,
  type IFootnoteRef,
  type IFootnotes,
  type IHeading,
  type IMarkdownFile,
  noteBackLabel,
  noteId,
  noteRefId,
} from "./markdownFileTokens";
import { alertLabel, type IAlertQuote } from "./markdownAlerts";
import { markdownHtml } from "./markdownFootnotes";
import type { IMarkdownTaskRef } from "./markdownTasks";
import { decodeEntities, plainText } from "./markdownText";
import {
  type IMediaKind,
  type IMediaTarget,
  type IMediaUrl,
  imageSizeStyle,
  EMPTY_MEDIA_URL,
  loadMediaUrl,
  refreshMediaUrl,
  retryMediaUrl,
  mediaFailed,
  markdownImageTarget,
  mediaLinkTarget,
  opensInEditor,
  prepareVideoFirstFrame,
  sameTarget,
  webMediaLinkTarget,
} from "./markdownImage";
import { createMarkdownLexer } from "./markdownLexer";
import {
  deniesFile,
  type IGalleryItem,
  type IViewedMedia,
  mediaFileName,
  mediaReference,
  PAIR_AGAIN,
} from "./media";
import { useMediaMenu } from "./MediaMenu";
import {
  type IMathReader,
  type IMathToken,
  loadMath,
  mathElement,
  mayHaveMath,
  readyMath,
} from "./markdownMath";
import { blockTasks, blockTokens, containsHtml } from "./markdownTokens";
import { opensInBrowser, useBrowserTab } from "./openInBrowser";
import OpenThread, { type IOpenThread } from "./OpenThread";
import { usePullRequestLinkCard } from "./PullRequestLinkCard";
import type { IWireTrackerList } from "./Infrastructure/sourceControlSettings";
import { LinkTrackersReader, useNeedsTrackers, useOpenIssueLink } from "./issueLinks";
import { useOpenPullRequestLink } from "./pullRequestLinks";
import type { IHostMarkdown } from "./pullRequestMarkdown";
import { EXTERNAL_LINK, sanitizeHtml, THREAD_LINK, THREAD_LINK_UNAVAILABLE } from "./sanitize";
import { StreamedCode } from "./StreamedCode";
import ThreadSession, {
  codeWrapped,
  commandHost,
  runReplyCommand,
  toggleCodeWrap,
  toggleBlockView,
} from "./ThreadSession";
import { Button } from "./ui/Button";
import { Caught } from "./ui/Caught";
import { MenuItem, MenuItemLabel, MenuPopup } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { stackedThreadToast, toastManager } from "./ui/toastStore";
import { hoverCard } from "./ui/Tooltip";
import {
  appOrigins,
  type ILinkTarget,
  type ISentMessage,
  type IThreadTarget,
  type IThreadTitle,
  sentSecret,
  threadLinkTarget,
} from "./userMessage";
import { useWorkspaceRoot } from "./workspaceRoot";
import { codeTheme, colorScheme } from "./Preferences";
import { editors, openInEditor, openInFileManager, openMode, openThreadLink } from "./Environment";
import { openView, rendersMath, wordWrap } from "./Settings";
import { type IWorkflowsView, viewHref } from "./Infrastructure/address";
import { workflowLinkView } from "./workflowLinks";
import { openPromptLink } from "./linkedPrompt";
import { promptLinkPath } from "./promptLink";
import { ThreadLinkCard } from "./ThreadLinkCard";

interface ITokenProps {
  token: Token;
}

const FILE_LINK =
  "group/file inline-block max-w-full cursor-pointer overflow-x-clip rounded-sm border-0 bg-transparent p-0 align-bottom font-medium text-ellipsis whitespace-nowrap text-(--file-link) [text-align:inherit] focus-visible:outline-current";

const CODE_ICON = "size-3.5 shrink-0";

const IMAGE_BORDER = "border border-[color-mix(in_srgb,var(--border)_40%,transparent)]";

// The .chat-markdown prose rules style every pre, including the highlighter's markup in here.
const CODE_BLOCK =
  "my-[0.65rem] overflow-hidden rounded-lg border border-[color-mix(in_srgb,var(--border)_70%,transparent)] bg-secondary text-start leading-snug [.chat-markdown>&:first-child]:mt-0 [.chat-markdown>&:last-child]:mb-0 [&_pre]:m-0 [&_pre]:rounded-none [&_pre]:border-0 [&_pre]:bg-transparent data-[wrap=true]:[&_pre]:whitespace-pre-wrap data-[wrap=true]:[&_pre]:wrap-anywhere";

const DIAGRAM_BLOCK =
  "my-[0.65rem] border border-transparent [.chat-markdown>&:first-child]:mt-0 [.chat-markdown>&:last-child]:mb-0";

ensureFileIconSprite();

const of = <T,>(props: ITokenProps) => props.token as unknown as T;

function Inline(props: { tokens: Token[] | undefined }) {
  return (
    <For each={props.tokens} keyed={false}>
      {(token) => <Dynamic component={INLINE[token().type] ?? TextToken} token={token()} />}
    </For>
  );
}

interface IFileLinks {
  cwd: () => string | undefined;
  /** The folder relative links and images are written from; a previewed file's own. */
  baseDir: () => string | undefined;
  suffixes: () => ReadonlyMap<string, string>;
  host: () => IFileLinkHost;
  /** The thread the text is in; null for text shown outside one. */
  thread: (() => IOpenThread) | null;
  /** The unsent thread a previewed file is open beside, which has no `thread`. */
  draftThreadId: string | null;
  // Text inside a link already belongs to it, so its paths don't become chips.
  inLink: boolean;
  /** Models named in the text become chips, and with `skills` so do skills. */
  mentions: boolean;
  skills: boolean;
  /** Whose places `#…` links go to; null where they're text. */
  fragments: "file" | "message" | null;
  /** The timeline row of the agent's reply the links are in. */
  replyId: () => string | null;
  /** The text is a reply's Markdown block drawn, whose own blocks can't be run or drawn. */
  embedded: boolean;
  /** The pull request the text is from, whose host's media the server reads. */
  page?: IHostMarkdown | undefined;
}

/** Whether a find is under way over this text, so what a match can be in stays in the page. */
export const MarkdownFinding = createContext<() => boolean>(() => false);

const FileLinkContext = createContext<IFileLinks>({
  cwd: () => undefined,
  baseDir: () => undefined,
  suffixes: () => new Map(),
  host: () => ({}),
  thread: null,
  draftThreadId: null,
  inLink: false,
  mentions: false,
  skills: false,
  fragments: null,
  replyId: () => null,
  embedded: false,
});

/** The media `find` makes out for the text's thread, signed so an unsent one can load it too. */
function threadMedia(
  files: IFileLinks,
  find: (threadId: string | undefined) => IMediaTarget | null,
): IMediaTarget | null {
  if (files.draftThreadId === null) return find(files.thread?.().Thread?.id);
  const target = find(files.draftThreadId);
  const cwd = files.cwd();
  return target === null || !("Resource" in target) || cwd === undefined
    ? target
    : { ...target, Resource: draftFileResource(target.Resource, cwd) };
}

export function FileIcon(props: { path: string; class: string }) {
  const icon = () => fileIconFor(props.path);
  return (
    <svg
      aria-hidden="true"
      class={props.class}
      style={{ color: `light-dark(${icon().Light}, ${icon().Dark})` }}
      viewBox="0 0 16 16"
    >
      <use href={`#${icon().Name}`} />
    </svg>
  );
}

// Follows AppBundleIcon in apps/web/src/components/chat/MarkdownFileLink.tsx.
/** A Mac app's own icon, or a folder until it loads. */
function MacAppIcon(props: { path: string }) {
  const icon = useMediaUrl({
    _tag: "native-app-icon",
    app: { _tag: "app-path", path: untrack(() => props.path) },
  });
  const [loadedUrl, setLoadedUrl] = createSignal<string | null>(null);
  const loaded = () => icon.state.Url !== null && loadedUrl() === icon.state.Url;
  return (
    <span
      aria-hidden="true"
      class="relative me-[0.2em] inline-block size-[1em] align-[calc((1cap-1em)/2)]"
    >
      <Folder class={`size-full text-icon-muted ${loaded() ? "invisible" : ""}`} />
      <Show when={icon.state.Url} keyed>
        {(url) => (
          <img
            src={url}
            alt=""
            class={`absolute inset-0 size-full object-contain ${loaded() ? "" : "invisible"}`}
            onLoad={() => setLoadedUrl(url)}
          />
        )}
      </Show>
    </span>
  );
}

// Follows MarkdownFileLink in apps/web/src/components/chat/MarkdownFileLink.tsx and its caller,
// `fileLinkChip` in apps/web/src/components/ChatMarkdown.tsx.
function FileChip(props: {
  link: IFileLink;
  /** The Markdown the chip stands for, which a table copy writes in its place. */
  copy: string;
  /** A link's own descriptive text, which then is the link in place of the chip. */
  label?: JSX.Element;
}) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const environmentOpenMode = useSelect(openMode, environment);
  const environmentEditors = useSelect(editors, environment);
  const files = useContext(FileLinkContext);
  const dispatch = useDispatch();
  const media = createMemo(
    () => threadMedia(files, (threadId) => mediaLinkTarget(props.link, files.cwd(), threadId)),
    { equals: sameTarget },
  );
  const onHost = () => environmentOpenMode() === "local-exec";
  // A Mac app is a folder, so there's no file to save or show.
  const isMacApp = () =>
    props.link.FilePath.endsWith(".app") &&
    environmentState().Replica.Config?.environment.platform.os === "darwin";
  const opensApp = () =>
    isMacApp() &&
    onHost() &&
    environmentState().Replica.Config?.availableEditors.includes("file-manager") === true;
  const panelPath = () =>
    (files.thread === null && files.draftThreadId === null) || isMacApp()
      ? null
      : chipPanelPath(props.link, files.cwd(), media() !== null);
  const reply = () => {
    const row = files.replyId();
    return row === null || files.thread === null
      ? null
      : { ThreadId: files.thread().ThreadId, RowId: row };
  };
  /** Where the file is: a link may name it loosely, from elsewhere than the workspace root. */
  const hostPath = async (): Promise<string> => {
    const { FilePath: path, LookupPath: lookupPath } = props.link;
    const threadId = files.thread?.().ThreadId;
    const session =
      threadId === undefined ? undefined : environmentState().Local.ThreadSessions[threadId];
    if (session === undefined || lookupPath === undefined) return path;
    return (await dispatch(linkedFilePath, session.$Id, path, lookupPath, reply())) ?? path;
  };
  const [viewing, setViewing] = createSignal<IMediaTarget | null>(null);
  const [menu, setMenu] = createSignal<{ X: number; Y: number; Origin: Element } | null>(null);
  const label = () => chipLabel(props.link, files.suffixes());
  const openEditor = async () => {
    const { link } = props;
    const cwd = files.cwd() ?? null;
    const app = opensApp();
    const path = await hostPath();
    if (app) await dispatch(openInFileManager, environment, path, false, "Unable to open file");
    else await dispatch(openInEditor, environment, editorTarget(link, path), cwd);
  };
  const preview = async () => {
    const target = media();
    const path = await hostPath();
    setViewing(
      target !== null &&
        "Resource" in target &&
        target.Resource._tag === "media-file" &&
        path !== props.link.FilePath
        ? { ...target, Resource: { ...target.Resource, path } }
        : target,
    );
  };
  const openFile = useOpenFile(useFileLinkPlace());
  const browser = useBrowserTab();
  const download = useFileDownload();
  const [folder, setFolder] = createSignal(false);
  const editorLabel = () => (opensApp() ? "Open app" : openInEditorLabel(environmentEditors()));
  const menuItems = () =>
    fileChipMenu({
      Link: props.link,
      Cwd: files.cwd(),
      Media: media() !== null,
      EditorLabel: onHost() ? editorLabel() : null,
      Browser: files.thread !== null && browser.offered() && opensInBrowser(props.link.FilePath),
      RevealLabel: onHost() ? revealLabel(environmentState().Replica.Config) : null,
      Download: files.cwd() !== undefined && !folder() && !isMacApp(),
    });
  const copyPath = async (id: "copy-relative" | "copy-full") => {
    const { link } = props;
    const cwd = files.cwd();
    if (await copyPendingText(hostPath().then((path) => fileChipCopy(id, link, path, cwd)))) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: id === "copy-relative" ? "Failed to copy relative path" : "Failed to copy full path",
        description: "Clipboard API unavailable.",
      }),
    );
  };
  const runMenuItem = ({ Id: id }: IFileChipMenuItem) => {
    setMenu(null);
    if (id === "copy-relative" || id === "copy-full") void copyPath(id);
    else if (id === "preview-media") void preview();
    else if (id === "open") void openEditor();
    else if (id === "download") download(files.cwd()!, hostPath());
    else if (id === "open-in-browser")
      browser.openFile({
        ThreadId: files.thread!().ThreadId,
        Path: props.link.FilePath,
        Cwd: files.cwd(),
      });
    else void hostPath().then((path) => dispatch(openInFileManager, environment, path, true));
  };
  const showMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const Origin = event.currentTarget as Element;
    setMenu({ ...contextMenuPoint(event, Origin), Origin });
  };
  const onClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const action = fileChipAction({
      Editor: onHost(),
      Modifier: opensInEditor(event),
      PanelPath: panelPath(),
      Media: media() !== null,
    });
    if (action === "menu") showMenu(event);
    else if (action === "editor") void openEditor();
    else if (action === "panel")
      openFile(panelPath()!, props.link.Line ?? null, props.link.LookupPath, reply());
    else void preview();
  };
  const tip = hoverCard(FileTip, {
    get path() {
      return props.link.FilePath;
    },
    get cwd() {
      return files.cwd();
    },
    get label() {
      return props.link.TargetPath;
    },
  });
  return (
    <>
      <Show
        when={props.label}
        fallback={
          <button
            ref={tip}
            type="button"
            class={FILE_LINK}
            dir="ltr"
            data-tip={props.link.TargetPath}
            data-tip-variant="code"
            data-tip-hoverable
            data-markdown-copy={props.copy}
            onClick={onClick}
            onContextMenu={showMenu}
            onKeyDown={openContextMenuFromKeyboard}
          >
            <Show
              when={
                isMacApp() ? resolvePathLinkTarget(props.link.FilePath, files.cwd() ?? "") : null
              }
              keyed
              fallback={
                <PathIcon
                  path={props.link.FilePath}
                  cwd={files.cwd()}
                  onFolder={() => setFolder(true)}
                  class="mr-[0.2em] inline size-[1em] align-[-0.125em]"
                />
              }
            >
              {(path) => <MacAppIcon path={path} />}
            </Show>
            <span class="underline decoration-transparent decoration-1 underline-offset-[0.2em] transition-[text-decoration-color] duration-150 ease-[ease] group-hover/file:decoration-current">
              {label()}
            </span>
          </button>
        }
      >
        <a
          ref={tip}
          href={props.link.TargetPath}
          class="select-text"
          data-tip={props.link.TargetPath}
          data-tip-variant="code"
          data-tip-hoverable
          data-markdown-copy={props.copy}
          onClick={onClick}
          // Middle-clicking an <a> skips onClick and would open href as a broken app route.
          onAuxClick={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onContextMenu={showMenu}
          onKeyDown={openContextMenuFromKeyboard}
        >
          {props.label}
        </a>
      </Show>
      <Presence when={menu()} keyed>
        {(at) => (
          <MenuPopup
            anchor={at()}
            origin={at().Origin}
            side="bottom"
            align="start"
            sideOffset={0}
            label={`File options for ${label()}`}
            onClose={() => setMenu(null)}
          >
            <For each={menuItems()}>
              {(item) => (
                <MenuItem onClick={() => runMenuItem(item)}>
                  <MenuItemLabel>{item.Label}</MenuItemLabel>
                </MenuItem>
              )}
            </For>
          </MenuPopup>
        )}
      </Presence>
      <Presence when={viewing()} keyed>
        {(held) => <MediaViewer target={held()} name={label()} onClose={() => setViewing(null)} />}
      </Presence>
    </>
  );
}

function ProseText(props: { text: string }) {
  const files = useContext(FileLinkContext);
  const parts = createMemo(() =>
    files.inLink ? [props.text] : prosePathParts(props.text, files.host().WindowsDrivePaths),
  );
  const plain = (text: () => string) => (
    <Show when={files.mentions} fallback={text()}>
      <MentionText text={text()} skills={files.skills} />
    </Show>
  );
  return (
    <Show when={parts().length > 1} fallback={plain(() => props.text)}>
      <For each={parts()} keyed={false}>
        {(part) => {
          const text = () => {
            const held = part();
            return typeof held === "string" ? held : held.Path;
          };
          const link = createMemo(() => {
            const held = part();
            return typeof held === "string"
              ? null
              : fileLinkFromProse(held.Path, files.cwd(), files.host());
          });
          return (
            <Show when={link()} fallback={plain(text)}>
              {(held) => <FileChip link={held()} copy={text()} />}
            </Show>
          );
        }}
      </For>
    </Show>
  );
}

function TextToken(props: ITokenProps) {
  const text = () => of<Tokens.Text>(props);
  return (
    <Show when={text().tokens} fallback={<ProseText text={decodeEntities(text().text)} />}>
      {(tokens) => <Inline tokens={tokens()} />}
    </Show>
  );
}

function LiteralToken(props: ITokenProps) {
  return <>{of<Tokens.Tag>(props).text}</>;
}

function CodeSpanToken(props: ITokenProps) {
  const files = useContext(FileLinkContext);
  const text = () => of<Tokens.Codespan>(props).text;
  const link = createMemo(() =>
    files.inLink ? null : fileLinkFromCode(text(), files.cwd(), files.baseDir(), files.host()),
  );
  return (
    <Show when={link()} fallback={<code>{text()}</code>}>
      {(held) => <FileChip link={held()} copy={of<Tokens.Codespan>(props).raw} />}
    </Show>
  );
}

function StrongToken(props: ITokenProps) {
  return (
    <strong>
      <Inline tokens={of<Tokens.Strong>(props).tokens} />
    </strong>
  );
}

function EmToken(props: ITokenProps) {
  return (
    <em>
      <Inline tokens={of<Tokens.Em>(props).tokens} />
    </em>
  );
}

function DelToken(props: ITokenProps) {
  return (
    <del>
      <Inline tokens={of<Tokens.Del>(props).tokens} />
    </del>
  );
}

function BrToken() {
  return <br />;
}

// The message whose context records name the thread chips in its text.
const MessageContext = createContext<ISentMessage | null>(null);

export function useThreadTitle(): IThreadTitle {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  return (threadId) => environmentState().Replica.Shell.Threads[threadId]?.title;
}

function UnavailableThread(props: { label: string; tip: string }) {
  return (
    <span class={THREAD_LINK_UNAVAILABLE} data-tip={props.tip}>
      <MessagesSquare />
      {props.label}
    </span>
  );
}

export function ThreadChip(props: { target: ILinkTarget }) {
  const openable = () =>
    "Ref" in props.target && props.target.Openable ? props.target : undefined;
  return (
    <Show
      when={openable()?.Ref.threadId}
      keyed
      fallback={
        "Unknown" in props.target ? (
          <UnavailableThread label={props.target.Unknown} tip={props.target.Unknown} />
        ) : (
          <UnavailableThread label={props.target.Title} tip="Thread on another machine" />
        )
      }
    >
      {(threadId: string) => (
        <Show when={openable()}>
          {(target) => <OpenableThread threadId={threadId} target={target()} />}
        </Show>
      )}
    </Show>
  );
}

/** Mounted once for each thread id. */
function OpenableThread(props: { threadId: string; target: IThreadTarget }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const linked = useLinkedThread(untrack(() => props.target.Lookup?.ThreadIds ?? [props.threadId]));
  const title = () => linked.known()?.Title.trim() || props.target.Title;
  const project = () => {
    const projectId = linked.known()?.ProjectId;
    return projectId == null ? undefined : environmentState().Replica.Shell.Projects[projectId];
  };
  const unknown = () => (linked.missing() ? props.target.Lookup?.Unknown : undefined);
  const card = {
    get threadId() {
      return linked.known()?.ThreadId ?? props.threadId;
    },
    get title() {
      return title();
    },
    get projectId() {
      return linked.known()?.ProjectId ?? null;
    },
  };
  return (
    <Show
      when={unknown() == null}
      fallback={<UnavailableThread label={unknown() ?? ""} tip="Thread no longer available" />}
    >
      <button
        type="button"
        class={`${THREAD_LINK} group/link`}
        aria-label={`Thread, ${title()}`}
        data-tip=""
        ref={hoverCard(ThreadLinkCard, card)}
        onClick={() => dispatch(openThreadLink, environment, card.threadId)}
      >
        <Show when={project()} fallback={<MessagesSquare />}>
          {(held) => <ProjectBadge project={held()} />}
        </Show>
        <span class="underline decoration-transparent decoration-1 underline-offset-[0.2em] transition-[text-decoration-color] duration-150 ease-[ease] group-hover/link:decoration-current">
          {title()}
        </span>
      </button>
    </Show>
  );
}

/** `children`, unless `href` is a sent message's reference to one of its records. */
function ContextReference(props: {
  href: string;
  label: string;
  source: string;
  children: JSX.Element;
}) {
  const message = useContext(MessageContext);
  const kind = createMemo(() =>
    message === null ? undefined : parseComposerContextHref(props.href)?.kind,
  );
  const records = () => message?.context?.records ?? [];
  const record = createMemo(() => sentRecord(props.href, records()));
  return (
    <Show when={kind()} fallback={props.children}>
      {(held) => (
        <ContextRecordChip
          label={record()?.label ?? props.label}
          kind={held()}
          record={record()}
          attachments={message?.attachments ?? []}
          records={records()}
          copy={props.source}
        />
      )}
    </Show>
  );
}

function LinkToken(props: ITokenProps) {
  const message = useContext(MessageContext);
  const link = () => of<Tokens.Link>(props);
  const secret = createMemo(() => sentSecret(link().href, message));
  return (
    <Show
      when={secret()}
      fallback={
        <ContextReference
          href={link().href}
          label={plainText(link().tokens)}
          source={props.token.raw}
        >
          <PlainLinkToken token={props.token} />
        </ContextReference>
      }
    >
      {(held) => <SecretChip name={held().Name} copy={held().Source} />}
    </Show>
  );
}

/** A click that follows the link here, rather than in another tab or window. */
export const isPlainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

function PlainLinkToken(props: ITokenProps) {
  const link = () => of<Tokens.Link>(props);
  const run = createMemo(() => workflowLinkView(link().href));
  const prompt = createMemo(() => promptLinkPath(link().href));
  return (
    <Show
      when={run()}
      fallback={
        <Show when={prompt()} fallback={<OtherLinkToken token={props.token} />}>
          {(path) => <PromptLink link={link()} path={path()} />}
        </Show>
      }
    >
      {(view) => <WorkflowLink link={link()} view={view()} />}
    </Show>
  );
}

function PromptLink(props: { link: Tokens.Link; path: string }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const files = useContext(FileLinkContext);
  return (
    <a
      href={props.link.href}
      data-tip="Add this prompt to a message box"
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        void dispatch(openPromptLink, environment, props.path);
      }}
    >
      <FileLinkContext value={{ ...files, inLink: true, mentions: false }}>
        <Inline tokens={props.link.tokens} />
      </FileLinkContext>
    </a>
  );
}

function WorkflowLink(props: { link: Tokens.Link; view: IWorkflowsView }) {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const files = useContext(FileLinkContext);
  return (
    <a
      href={viewHref(props.view)}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        void dispatch(openView, environment, props.view);
      }}
    >
      <FileLinkContext value={{ ...files, inLink: true, mentions: false }}>
        <Inline tokens={props.link.tokens} />
      </FileLinkContext>
    </a>
  );
}

function OtherLinkToken(props: ITokenProps) {
  const link = () => of<Tokens.Link>(props);
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const title = useThreadTitle();
  const thread = createMemo((): ILinkTarget | null => {
    const { href, text } = link();
    // An autolink's text is its own URL, which is no label.
    const label = text.trim() && parseThreadLinkHref(text, appOrigins()) === null ? text : null;
    return threadLinkTarget(href, label, environmentState().EnvironmentId, title);
  });
  const files = useContext(FileLinkContext);
  const file = createMemo(() =>
    fileLinkFromHref(link().href, files.cwd(), files.baseDir(), files.host()),
  );
  const pullRequestCard = usePullRequestLinkCard(() => link().href);
  const [viewing, setViewing] = createSignal<IMediaTarget | null>(null);
  const inner = () => (
    <FileLinkContext value={{ ...files, inLink: true, mentions: false }}>
      <Inline tokens={link().tokens} />
    </FileLinkContext>
  );
  return (
    <Show
      when={thread()}
      fallback={
        <Show
          when={file()}
          fallback={
            <Show
              when={EXTERNAL_LINK.test(link().href) || isEditorLinkHref(link().href)}
              fallback={
                <Show
                  when={files.fragments !== null && link().href.startsWith("#")}
                  fallback={
                    <a data-tip={link().href} data-tip-hoverable>
                      {inner()}
                    </a>
                  }
                >
                  <a href={link().href}>{inner()}</a>
                </Show>
              }
            >
              <a
                href={link().href}
                {...(EXTERNAL_LINK.test(link().href)
                  ? { target: "_blank", rel: "noopener noreferrer" }
                  : {})}
                {...pullRequestCard()}
                onClick={(event) => {
                  const media = webMediaLinkTarget(link().href);
                  if (media === null || event.defaultPrevented || !isPlainClick(event)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setViewing(media);
                }}
              >
                {inner()}
              </a>
              <Presence when={viewing()} keyed>
                {(held) => (
                  <MediaViewer
                    target={held()}
                    name={plainText(link().tokens) || link().href}
                    onClose={() => setViewing(null)}
                  />
                )}
              </Presence>
            </Show>
          }
        >
          {(held) => (
            <Show
              when={!labelNamesFile(plainText(link().tokens), link().href)}
              fallback={<FileChip link={held()} copy={link().raw} />}
            >
              <FileChip link={held()} copy={link().raw} label={inner()} />
            </Show>
          )}
        </Show>
      }
    >
      {(target) => <ThreadChip target={target()} />}
    </Show>
  );
}

/** A file link among raw HTML: a link, code or a bare path that `RawHtml` found. */
function HtmlFileLink(props: { source: HTMLElement }) {
  const files = useContext(FileLinkContext);
  const source = untrack(() => props.source);
  const text = source.textContent ?? "";
  const href = source.getAttribute("data-file-href");
  const link = createMemo(() => {
    if (href !== null) return fileLinkFromHref(href, files.cwd(), files.baseDir(), files.host());
    return source.nodeName === "CODE"
      ? fileLinkFromCode(text, files.cwd(), files.baseDir(), files.host())
      : fileLinkFromProse(text, files.cwd(), files.host());
  });
  if (href === null)
    return (
      <Show when={link()} fallback={source}>
        {(held) => (
          <FileChip link={held()} copy={source.nodeName === "CODE" ? `\`${text}\`` : text} />
        )}
      </Show>
    );
  const label = [...source.childNodes];
  const named = labelNamesFile(text, href);
  return (
    <Show
      when={link()}
      fallback={
        <a data-tip={href} data-tip-hoverable>
          {label}
        </a>
      }
    >
      {(held) => (
        <FileChip
          link={held()}
          copy={fileLinkSource(text, href, held())}
          {...(named ? {} : { label })}
        />
      )}
    </Show>
  );
}

const UNAVAILABLE_LABEL: Record<IMediaKind, string> = {
  image: "Image unavailable",
  video: "Video unavailable",
  audio: "Audio unavailable",
};

function ImageUnavailable(props: { alt: string; kind?: IMediaKind; detail?: string | undefined }) {
  return (
    <span class="inline-flex items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0">
      <TriangleAlert />
      {[UNAVAILABLE_LABEL[props.kind ?? "image"], props.alt, props.detail]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

const DENIED_MEDIA = { ...EMPTY_MEDIA_URL, Failed: true };

export function useMediaUrl(
  resource: AssetResource,
  /** Signs a thread's file again whenever the agent may have rewritten it. */
  options: { FollowChanges?: boolean } = {},
) {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const local = useProvider(MediaUrlProvider, () => ({ ...EMPTY_MEDIA_URL }));
  const dispatch = useDispatch();
  const localState = useEntity(local);
  const denied = () => deniesFile(resource, environmentState().Session);
  const load = () =>
    denied()
      ? Promise.resolve()
      : dispatch(loadMediaUrl, local, environmentState().EnvironmentId, resource);
  onSettled(() => {
    void load();
  });
  if (options.FollowChanges === true && resource._tag === "media-file") {
    const { threadId } = resource;
    createEffect(
      () => environmentState().Local.ThreadSessions[threadId]?.FilesRevision ?? 0,
      () => {
        if (!untrack(denied))
          void dispatch(refreshMediaUrl, local, untrack(environmentState).EnvironmentId, resource);
      },
      { defer: true },
    );
  }
  return {
    get state() {
      return denied() ? DENIED_MEDIA : localState();
    },
    /** Why it can't load, where trying again wouldn't help. */
    get detail() {
      return denied() ? PAIR_AGAIN : undefined;
    },
    reload: load,
    retry: () =>
      denied()
        ? Promise.resolve()
        : dispatch(retryMediaUrl, local, environmentState().EnvironmentId, resource),
    failed: () => void dispatch(mediaFailed, local, environmentState().EnvironmentId, resource),
  };
}

const MediaUrlProvider = createProvider<IMediaUrl>("MediaUrl", { component: true });

const MEDIA_PLACEHOLDER = `rounded-lg ${IMAGE_BORDER} bg-[color-mix(in_srgb,var(--muted)_60%,transparent)]`;

// Follows MediaVideoPlayer in apps/web/src/components/media/MediaVideoPlayer.tsx.
function ShownVideo(props: {
  src: string | null;
  sourceFailed: boolean;
  alt: string;
  detail?: string | undefined;
  source: IViewedMedia["Source"];
  root?: string | undefined;
  open?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  onSourceError?: () => void;
}) {
  const [erroredSrc, setErroredSrc] = createSignal<string | null>(null);
  const failed = () => props.sourceFailed || (props.src !== null && erroredSrc() === props.src);
  const item = (): IGalleryItem => ({
    Kind: "video",
    Name: props.alt,
    Src: props.src,
    Source: props.source,
    Root: props.root,
    Open: props.open,
  });
  const menu = useMediaMenu(item);
  return (
    <>
      <span
        class="inline-block w-full max-w-[min(100%,30rem)] align-top"
        onContextMenu={menu.show}
        onKeyDown={openContextMenuFromKeyboard}
      >
        <Show
          when={!failed()}
          fallback={
            <span
              role="alert"
              class={`flex aspect-video w-full flex-col items-center justify-center gap-3 p-4 text-center text-[0.75rem] text-muted-foreground ${MEDIA_PLACEHOLDER}`}
            >
              <ImageUnavailable alt={props.alt} kind="video" detail={props.detail} />
              <span class="flex flex-wrap items-center justify-center gap-2">
                <Show when={props.onRetry}>
                  {(retry) => (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setErroredSrc(null);
                        retry()();
                      }}
                    >
                      <RotateCw />
                      Retry video
                    </Button>
                  )}
                </Show>
                <OpenOriginal item={item()} />
              </span>
            </span>
          }
        >
          <Show
            when={props.src}
            keyed
            fallback={
              <span
                role="status"
                aria-label="Loading video"
                class={`block aspect-video w-full ${MEDIA_PLACEHOLDER}`}
              />
            }
          >
            {(src) => (
              <video
                class={`block aspect-video max-h-[30rem] w-full bg-black object-contain ${MEDIA_PLACEHOLDER}`}
                src={src}
                aria-label={props.alt || "Video preview"}
                controls
                playsinline
                preload="metadata"
                onLoadedMetadata={(event) => prepareVideoFirstFrame(event.currentTarget)}
                onError={() => reportError(props.onSourceError, () => setErroredSrc(src))}
              />
            )}
          </Show>
        </Show>
      </span>
      {menu.popup()}
    </>
  );
}

/** A signed source's owner decides whether its failure is final, since it may sign it again. */
const reportError = (onSourceError: (() => void) | undefined, fail: () => void) =>
  (onSourceError ?? fail)();

// Follows the audio branch of `img` in apps/web/src/components/ChatMarkdown.tsx.
function EmbeddedSound(props: { target: IMediaTarget; alt: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const openInPanel = useOpenInPanel();
  const target = untrack(() => props.target);
  const file =
    "Resource" in target && target.Resource._tag === "media-file" ? target.Resource : null;
  return (
    <AudioChip
      name={mediaFileName({
        Kind: "image",
        Name: props.alt || "Audio",
        Source: "Direct" in target ? target : { Resource: target.Resource },
      })}
      mimeType=""
      environmentId={environmentState().EnvironmentId}
      heldUrl={"Direct" in target ? target.Direct : undefined}
      resource={"Resource" in target ? target.Resource : undefined}
      onOpen={file === null ? undefined : () => openInPanel(file.path, null)}
    />
  );
}

/** A sound uploaded to a pull request's host. */
function ShownAudio(props: { src: string | null; alt: string }) {
  const [erroredSrc, setErroredSrc] = createSignal<string | null>(null);
  const failed = () => props.src !== null && erroredSrc() === props.src;
  return (
    <Show
      when={!failed()}
      fallback={
        <span
          role="alert"
          class={`inline-block rounded-md ${IMAGE_BORDER} bg-[color-mix(in_srgb,var(--muted)_40%,transparent)] px-2 py-1 text-[0.75rem] text-muted-foreground`}
        >
          <ImageUnavailable alt={props.alt} kind="audio" />
        </span>
      }
    >
      <Show when={props.src} keyed fallback={<span role="status" aria-label="Loading audio" />}>
        {(src) => (
          <audio
            class="inline-block h-10 w-full max-w-[min(100%,30rem)] align-middle"
            src={src}
            aria-label={props.alt || "Audio preview"}
            controls
            preload="metadata"
            onError={() => setErroredSrc(src)}
          />
        )}
      </Show>
    </Show>
  );
}

/** Opens a thread's file in the right panel. Undefined for one outside the thread's folder. */
function useFileOpener(resource: () => AssetResource, root: () => string | undefined) {
  const openInPanel = useOpenInPanel();
  return () => {
    const held = resource();
    if (held._tag !== "media-file") return undefined;
    const reference = mediaReference({
      Kind: "image",
      Name: "",
      Source: { Resource: held },
      Root: root(),
    });
    const path = reference?.kind === "file" ? reference.relativePath : undefined;
    return path ? () => openInPanel(path, null) : undefined;
  };
}

function FileMedia(props: {
  kind: IMediaKind;
  resource: AssetResource;
  fragment: string;
  alt: string;
  standalone: boolean;
  style?: string | undefined;
}) {
  const files = useContext(FileLinkContext);
  const media = useMediaUrl(
    untrack(() => props.resource),
    { FollowChanges: untrack(() => props.kind) === "image" },
  );
  const open = useFileOpener(() => props.resource, files.cwd);
  const src = () => (media.state.Url === null ? null : media.state.Url + props.fragment);
  return (
    <Show
      when={props.kind === "image"}
      fallback={
        <ShownVideo
          src={src()}
          sourceFailed={media.state.Failed}
          alt={props.alt}
          detail={media.detail}
          source={{ Resource: props.resource }}
          root={files.cwd()}
          open={open()}
          onRetry={media.detail === undefined ? () => void media.reload() : undefined}
          onSourceError={media.failed}
        />
      }
    >
      <ShownImage
        src={src()}
        sourceFailed={media.state.Failed}
        size={media.state.Size}
        alt={props.alt}
        detail={media.detail}
        standalone={props.standalone}
        style={props.style}
        source={{ Resource: props.resource }}
        root={files.cwd()}
        open={open()}
        onSourceError={media.failed}
      />
    </Show>
  );
}

const isHostMedia = (url: string) => sourceControlClients.mediaUrl(url) !== null;

// Follows PullRequestHostMedia in apps/web/src/components/pullRequest/PullRequestMarkdown.tsx.
/** Media uploaded to a pull request's host, which the server reads as its account can. */
export function HostMedia(props: {
  url: string;
  /** Unknown where the host's address doesn't say, which loading it finds out. */
  kind: IMediaKind | "unknown";
  alt: string;
  page: IHostMarkdown;
  standalone: boolean;
  /** The size its author gave an image. */
  style?: string | undefined;
  /** Stands in for a file that's neither an image nor a video. */
  fallback?: JSX.Element;
}) {
  const url = untrack(() => props.url);
  const fetchUrl = sourceControlClients.mediaUrl(url)?.fetchUrl ?? url;
  const page = untrack(() => props.page);
  const resource: AssetResource = {
    _tag: SOURCE_CONTROL_MEDIA_ASSET,
    cwd: page.Cwd,
    url: fetchUrl,
    repository: page.Repository,
  };
  const media = useMediaUrl(resource);
  // Without an account that can read it, a public file still loads from the host itself.
  const src = () => media.state.Url ?? (media.state.Failed ? fetchUrl : null);
  const [found, setFound] = createSignal<"image" | "video" | "other">("image");
  const kind = () => (props.kind === "unknown" ? found() : props.kind);
  return (
    <Switch>
      <Match when={kind() === "image"}>
        <ShownImage
          src={src()}
          sourceFailed={false}
          size={media.state.Size}
          alt={props.alt}
          standalone={props.standalone}
          style={props.style}
          source={{ Resource: resource }}
          {...(props.kind === "unknown" ? { onSourceError: () => setFound("video") } : {})}
        />
      </Match>
      <Match when={kind() === "video"}>
        <ShownVideo
          src={src()}
          sourceFailed={false}
          alt={props.alt}
          source={{ Resource: resource }}
          onRetry={() => void media.reload()}
          {...(props.kind === "unknown" ? { onSourceError: () => setFound("other") } : {})}
        />
      </Match>
      <Match when={kind() === "audio"}>
        <ShownAudio src={src()} alt={props.alt} />
      </Match>
      <Match when={kind() === "other"}>{props.fallback}</Match>
    </Switch>
  );
}

type IToolImageSize = "strip" | "detail";

const TOOL_IMAGE_HEIGHT: Record<IToolImageSize, string> = { strip: "max-h-40", detail: "max-h-64" };

/** An image a tool opened or returned, signed like a markdown image of a workspace file. */
export function ViewedImage(props: {
  resource: AssetResource;
  fragment: string;
  alt: string;
  size: IToolImageSize;
  /** The tool is still running, so the file may not exist yet: hold a frame without asking for it. */
  pending?: boolean;
  knownSize?: IAssetUrl["Size"];
}) {
  return (
    <Show when={!props.pending} fallback={<PendingImage size={props.knownSize ?? null} />}>
      <SignedViewedImage {...props} />
    </Show>
  );
}

// Follows ChatMarkdownAssetImage's frame at the strip's 10rem height.
function PendingImage(props: { size: IAssetUrl["Size"] | null }) {
  const style = (): JSX.CSSProperties => {
    if (props.size == null) return { "max-width": `min(100%, 30rem, ${160 / 9}rem)` };
    const { Width: width, Height: height } = props.size;
    return {
      width: `${width}px`,
      height: "auto",
      "aspect-ratio": `${width} / ${height}`,
      "max-width": `min(100%, 30rem, ${(10 * width) / height}rem)`,
    };
  };
  return (
    <span
      class={`relative inline-block aspect-video w-full max-w-[min(100%,30rem)] overflow-hidden rounded-lg ${IMAGE_BORDER} bg-[color-mix(in_srgb,var(--muted)_60%,transparent)] align-top`}
      style={style()}
      role="status"
      aria-label="Loading image"
    />
  );
}

function SignedViewedImage(props: {
  resource: AssetResource;
  fragment: string;
  alt: string;
  size: IToolImageSize;
  knownSize?: IAssetUrl["Size"];
}) {
  const media = useMediaUrl(
    untrack(() => props.resource),
    { FollowChanges: true },
  );
  const root = useWorkspaceRoot();
  const open = useFileOpener(() => props.resource, root);
  return (
    <ShownImage
      src={media.state.Url === null ? null : media.state.Url + props.fragment}
      sourceFailed={media.state.Failed}
      size={media.state.Size ?? props.knownSize ?? null}
      alt={props.alt}
      detail={media.detail}
      standalone={false}
      tool={props.size}
      source={{ Resource: props.resource }}
      root={root()}
      open={open()}
      onSourceError={media.failed}
    />
  );
}

const viewedKind = (kind: IMediaKind) => (kind === "video" ? "video" : "image");

function FileViewer(props: {
  kind: IMediaKind;
  resource: AssetResource;
  name: string;
  onClose: () => void;
}) {
  const files = useContext(FileLinkContext);
  const media = useMediaUrl(
    untrack(() => props.resource),
    { FollowChanges: untrack(() => props.kind) === "image" },
  );
  const open = useFileOpener(() => props.resource, files.cwd);
  return (
    <MediaDialog
      items={[
        {
          Kind: viewedKind(props.kind),
          Name: props.name,
          Src: media.state.Url,
          Failed: media.state.Failed,
          Detail: media.detail,
          Source: { Resource: props.resource },
          Root: files.cwd(),
          Open: open(),
          Attach: true,
          Retry: media.detail === undefined ? () => void media.reload() : undefined,
          SourceError: media.failed,
        },
      ]}
      onClose={props.onClose}
    />
  );
}

// Follows resolveMarkdownMediaPreview in apps/web/src/components/chat/ExpandedImagePreview.tsx,
// showing a failure in the viewer rather than a toast.
function MediaViewer(props: { target: IMediaTarget; name: string; onClose: () => void }) {
  return (
    <>
      {"Direct" in props.target ? (
        <MediaDialog
          items={[
            {
              Kind: viewedKind(props.target.Kind),
              Name: props.name,
              Src: props.target.Direct,
              Source: { Direct: props.target.Direct },
              Attach: true,
            },
          ]}
          onClose={props.onClose}
        />
      ) : (
        <FileViewer
          kind={props.target.Kind}
          resource={props.target.Resource}
          name={props.name}
          onClose={props.onClose}
        />
      )}
    </>
  );
}

// Follows ChatMarkdownImage in apps/web/src/components/chat/ChatMarkdownMedia.tsx.
export function ShownImage(props: {
  src: string | null;
  sourceFailed: boolean;
  size: IAssetUrl["Size"] | null;
  alt: string;
  standalone: boolean;
  /** A tool's image, at stock's 10rem in a viewed-image strip or 16rem in its expanded row. */
  tool?: IToolImageSize;
  source: IViewedMedia["Source"];
  /** Why it can't load, where the user can do something about it. */
  detail?: string | undefined;
  /** The size its author gave it, in place of `size`. */
  style?: string | undefined;
  root?: string | undefined;
  open?: (() => void) | undefined;
  onSourceError?: () => void;
}) {
  const { inLink } = useContext(FileLinkContext);
  const [loaded, setLoaded] = createSignal(false);
  const [erroredSrc, setErroredSrc] = createSignal<string | null>(null);
  const failed = () => props.sourceFailed || (props.src !== null && erroredSrc() === props.src);
  const settled = () => props.src !== null && !failed() && (!props.standalone || loaded());
  const style = () => props.style || imageSizeStyle(props.size);
  const events = {
    onLoad: () => setLoaded(true),
    onError: () => {
      const { src } = props;
      reportError(props.onSourceError, () => setErroredSrc(src));
    },
  };
  const item = (): IGalleryItem => ({
    Kind: "image",
    Name: props.alt,
    Src: props.src,
    Failed: failed(),
    Detail: props.detail,
    Source: props.source,
    Root: props.root,
    Open: props.open,
    Attach: true,
    SourceError: props.onSourceError ?? (() => setErroredSrc(props.src)),
  });
  const gallery = useGallery(item);
  const menu = useMediaMenu(item);
  const expand = (event: Event) => {
    if ((event.currentTarget as Element).closest("a")) return;
    event.preventDefault();
    event.stopPropagation();
    gallery.expand();
  };
  const showMenu = (event: MouseEvent & { readonly currentTarget: Element }) => {
    if (event.currentTarget.closest("a") === null) menu.show(event);
  };
  return (
    <>
      <Show
        when={settled() ? props.src : null}
        fallback={
          <Show
            when={props.standalone}
            fallback={
              <Show when={failed()} fallback={<span role="status" aria-label="Loading image" />}>
                <span
                  class={`inline-block rounded-md ${IMAGE_BORDER} bg-[color-mix(in_srgb,var(--muted)_40%,transparent)] px-2 py-1 text-[0.75rem] text-muted-foreground`}
                  onContextMenu={showMenu}
                >
                  <ImageUnavailable alt={props.alt} detail={props.detail} />
                </span>
              </Show>
            }
          >
            <span
              class={`relative inline-block aspect-video w-full max-w-[min(100%,30rem)] overflow-hidden rounded-lg ${IMAGE_BORDER} bg-[color-mix(in_srgb,var(--muted)_60%,transparent)] align-top`}
              style={style()}
              role={failed() ? "alert" : "status"}
              aria-label={failed() ? undefined : "Loading image"}
              onContextMenu={showMenu}
            >
              <Show
                when={failed()}
                fallback={
                  <Show when={props.src}>
                    {(src) => (
                      <img
                        class="invisible absolute inset-0 size-full"
                        src={src()}
                        alt=""
                        {...events}
                      />
                    )}
                  </Show>
                }
              >
                <span class="flex h-full items-center justify-center p-2 text-center text-[0.75rem] text-muted-foreground">
                  <ImageUnavailable alt={props.alt} detail={props.detail} />
                </span>
              </Show>
            </span>
          </Show>
        }
      >
        {(src) => (
          <img
            ref={gallery.hold}
            class={`h-auto w-auto max-w-[min(100%,30rem)] cursor-zoom-in rounded-lg ${IMAGE_BORDER} object-contain ${props.tool === undefined ? "max-h-[30rem]" : TOOL_IMAGE_HEIGHT[props.tool]}`}
            src={src()}
            alt={props.alt}
            style={style()}
            decoding="async"
            loading="lazy"
            draggable="false"
            role="button"
            tabindex={0}
            aria-label={`Preview ${props.alt.trim() || "image"}`}
            data-tip={inLink ? undefined : menu.tip()}
            data-tip-variant="code"
            onClick={expand}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") expand(event);
              else openContextMenuFromKeyboard(event);
            }}
            onContextMenu={showMenu}
            {...events}
          />
        )}
      </Show>
      {gallery.dialog()}
      {menu.popup()}
    </>
  );
}

function MarkdownImage(props: { token: Tokens.Image; standalone: boolean }) {
  return (
    <EmbeddedMedia
      src={props.token.href}
      alt={props.token.text}
      standalone={props.standalone}
      fallback={props.token.text}
    />
  );
}

/** An image `RawHtml` took out of its HTML. */
function HtmlImage(props: { image: HTMLElement; standalone: boolean }) {
  const scheme = useSelect(colorScheme, useProvider(Environment));
  const image = untrack(() => props.image);
  const alt = image.getAttribute("alt") ?? "";
  const src = () =>
    image.getAttribute(`data-${scheme()}-src`) ?? image.getAttribute("data-image-src") ?? "";
  return (
    <EmbeddedMedia
      src={src()}
      alt={alt}
      standalone={props.standalone}
      style={image.style.cssText}
      fallback={<ImageUnavailable alt={alt} />}
    />
  );
}

function EmbeddedMedia(props: {
  src: string;
  alt: string;
  standalone: boolean;
  style?: string;
  /** For a `src` nothing can be loaded from. */
  fallback: JSX.Element;
}) {
  const files = useContext(FileLinkContext);
  const target = createMemo(
    () =>
      threadMedia(files, (threadId) => markdownImageTarget(props.src, files.baseDir(), threadId)),
    { equals: sameTarget },
  );
  return (
    <Show when={target()} keyed fallback={props.fallback}>
      {(held) =>
        "Direct" in held && files.page !== undefined && isHostMedia(held.Direct) ? (
          <HostMedia
            url={held.Direct}
            kind={held.Kind}
            alt={props.alt}
            page={files.page}
            standalone={props.standalone}
            style={props.style}
          />
        ) : held.Kind === "audio" ? (
          <EmbeddedSound target={held} alt={props.alt} />
        ) : "Resource" in held ? (
          <FileMedia
            kind={held.Kind}
            resource={held.Resource}
            fragment={held.Fragment}
            alt={props.alt}
            standalone={props.standalone}
            style={props.style}
          />
        ) : held.Kind === "video" ? (
          <ShownVideo
            src={held.Direct}
            sourceFailed={false}
            alt={props.alt}
            source={{ Direct: held.Direct }}
            onRetry={() => {}}
          />
        ) : (
          <ShownImage
            src={held.Direct}
            sourceFailed={false}
            size={null}
            alt={props.alt}
            standalone={props.standalone}
            style={props.style}
            source={{ Direct: held.Direct }}
          />
        )
      }
    </Show>
  );
}

function ImageToken(props: ITokenProps) {
  const image = () => of<Tokens.Image>(props);
  return (
    <ContextReference href={image().href} label={image().text} source={props.token.raw}>
      <MarkdownImage token={image()} standalone={false} />
    </ContextReference>
  );
}

/** How a place a link can name is marked: a file has its page to itself, a message doesn't. */
const fragment = (places: IFileLinks["fragments"], id: string) =>
  places === "file" ? { id } : { "data-fragment": id };

function MathToken(props: ITokenProps) {
  const drawn = createMemo(() => mathElement(of<IMathToken>(props).Formula.Svg));
  return <>{drawn()}</>;
}

function FootnoteRefToken(props: ITokenProps) {
  const ref = () => of<IFootnoteRef>(props);
  const { fragments } = useContext(FileLinkContext);
  return (
    <sup>
      <a
        data-footnote-ref=""
        href={`#${noteId(ref().Number)}`}
        {...fragment(fragments, noteRefId(ref().Number, ref().Occurrence))}
      >
        {ref().Number}
      </a>
    </sup>
  );
}

function FootnoteBackToken(props: ITokenProps) {
  const back = () => of<IFootnoteBack>(props);
  return (
    <>
      {" "}
      <a
        data-footnote-backref=""
        aria-label={noteBackLabel(back())}
        href={`#${noteRefId(back().Number, back().Occurrence)}`}
      >
        ↩
        <Show when={back().Occurrence > 1}>
          <sup>{back().Occurrence}</sup>
        </Show>
      </a>
    </>
  );
}

const INLINE: Record<string, Component<ITokenProps>> = {
  footnoteRef: FootnoteRefToken,
  footnoteBack: FootnoteBackToken,
  math: MathToken,
  codespan: CodeSpanToken,
  strong: StrongToken,
  em: EmToken,
  del: DelToken,
  br: BrToken,
  link: LinkToken,
  image: ImageToken,
  html: LiteralToken,
  escape: LiteralToken,
};

function Blocks(props: {
  tokens: Token[];
  loose?: boolean;
  /** Its checkbox opens the first block, which must be a paragraph. */
  task?: Tokens.ListItem | undefined;
}) {
  const path = useContext(BlockPath);
  const blocks = createMemo(() => blockTokens(props.tokens, props.loose));
  return (
    <For each={blocks()} keyed={false}>
      {(token, index) => (
        <BlockPath value={childPath(path, index)}>
          <Show
            when={index === 0 ? props.task : undefined}
            fallback={<Dynamic component={BLOCK[token().type] ?? TextToken} token={token()} />}
          >
            {(task) => (
              <p>
                <TaskCheckbox item={task()} />{" "}
                <Inline tokens={(token() as Tokens.Paragraph).tokens} />
              </p>
            )}
          </Show>
        </BlockPath>
      )}
    </For>
  );
}

function ParagraphToken(props: ITokenProps) {
  const tokens = () => of<Tokens.Paragraph>(props).tokens;
  const alone = () => {
    const shown = tokens().filter((token) => token.type !== "text" || token.raw.trim() !== "");
    const image = shown.length === 1 && shown[0]!.type === "image" ? shown[0] : null;
    return image !== null && parseComposerContextHref((image as Tokens.Image).href) === null
      ? (image as Tokens.Image)
      : null;
  };
  return (
    <p>
      <Show when={alone()} fallback={<Inline tokens={tokens()} />}>
        {(image) => <MarkdownImage token={image()} standalone />}
      </Show>
    </p>
  );
}

function HeadingToken(props: ITokenProps) {
  const heading = () => of<IHeading>(props);
  const files = useContext(FileLinkContext);
  return (
    <Dynamic
      component={`h${heading().depth}`}
      id={heading().Id}
      ref={(element: HTMLElement) => headingTokens.set(element, () => heading().tokens)}
    >
      <FileLinkContext value={{ ...files, mentions: false }}>
        <Inline tokens={heading().tokens} />
      </FileLinkContext>
    </Dynamic>
  );
}

function BlockquoteToken(props: ITokenProps) {
  return (
    <blockquote
      role={of<IAlertQuote>(props).Alert === undefined ? undefined : "note"}
      data-markdown-alert={of<IAlertQuote>(props).Alert}
    >
      <Show when={of<IAlertQuote>(props).Alert}>
        {(kind) => <p data-markdown-alert-label>{alertLabel(kind())}</p>}
      </Show>
      <Blocks tokens={of<IAlertQuote>(props).tokens} />
    </blockquote>
  );
}

function HrToken() {
  return <hr />;
}

function HtmlBlockToken(props: ITokenProps) {
  return <p>{of<Tokens.HTML>(props).text}</p>;
}

/** Set where checking a task edits the file: false when the task couldn't be found in it. */
const TaskContext = createContext<((item: Tokens.ListItem, checked: boolean) => boolean) | null>(
  null,
);

function TaskCheckbox(props: { item: Tokens.ListItem }) {
  const toggle = useContext(TaskContext);
  return (
    <input
      type="checkbox"
      name="markdown-task"
      aria-label={toggle === null ? undefined : "Toggle task"}
      checked={props.item.checked === true}
      disabled={toggle === null}
      onChange={(event) => {
        const input = event.currentTarget;
        if (toggle?.(props.item, input.checked) !== true) input.checked = !input.checked;
      }}
    />
  );
}

function ListItem(props: { item: Tokens.ListItem }) {
  const inParagraph = () =>
    props.item.loose && blockTokens(props.item.tokens, true)[0]?.type === "paragraph";
  return (
    <li class={{ "task-list-item": props.item.task }}>
      <Show when={props.item.task && !inParagraph()}>
        <TaskCheckbox item={props.item} />{" "}
      </Show>
      <Blocks
        tokens={props.item.tokens}
        loose={props.item.loose}
        task={props.item.task && inParagraph() ? props.item : undefined}
      />
    </li>
  );
}

function ListToken(props: ITokenProps) {
  const path = useContext(BlockPath);
  const list = () => of<Tokens.List>(props);
  const lastNumber = () => Number(list().start || 1) + list().items.length - 1;
  return (
    <Dynamic
      component={list().ordered ? "ol" : "ul"}
      start={list().ordered && list().start !== 1 ? list().start : undefined}
      class={{ "wide-markers": list().ordered && lastNumber() >= 10 }}
    >
      <For each={list().items} keyed={false}>
        {(item, index) => (
          <BlockPath value={childPath(path, index)}>
            <ListItem item={item()} />
          </BlockPath>
        )}
      </For>
    </Dynamic>
  );
}

function FootnotesToken(props: ITokenProps) {
  const path = useContext(BlockPath);
  const { fragments } = useContext(FileLinkContext);
  return (
    <section data-footnotes="" aria-label="Footnotes">
      <ol>
        <For each={of<IFootnotes>(props).items} keyed={false}>
          {(note, index) => (
            <BlockPath value={childPath(path, index)}>
              <li {...fragment(fragments, noteId(note().Number))}>
                <Blocks tokens={note().tokens} />
              </li>
            </BlockPath>
          )}
        </For>
      </ol>
    </section>
  );
}

function TableCell(props: { cell: Tokens.TableCell; tag: "th" | "td" }) {
  return (
    <Dynamic
      component={props.tag}
      style={props.cell.align === null ? undefined : { "text-align": props.cell.align }}
    >
      <Inline tokens={props.cell.tokens} />
    </Dynamic>
  );
}

function TableToken(props: ITokenProps) {
  const table = () => of<Tokens.Table>(props);
  let element: HTMLTableElement | undefined;
  return (
    <div class="chat-markdown-table-container">
      <TableScroller>
        <table ref={element}>
          <thead>
            <tr>
              <For each={table().header} keyed={false}>
                {(cell) => <TableCell cell={cell()} tag="th" />}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={table().rows} keyed={false}>
              {(row) => (
                <tr>
                  <For each={row()} keyed={false}>
                    {(cell) => <TableCell cell={cell()} tag="td" />}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </TableScroller>
      <TableCopyMenu table={() => element} />
    </div>
  );
}

// A block's place in its row, from the top-level block down through each nested block and list
// item. A message's blocks remount as its turn settles and as the timeline windows, so the session
// keeps a code block's wrap choice by this path.
const BlockPath = createContext<string | null>(null);
const childPath = (path: string | null, index: number) =>
  path === null ? null : `${path}.${index}`;

function CodeTitle(props: { fence: IFence }) {
  const languageFile = () => languageFileName(props.fence.Language);
  return (
    <span class="inline-flex min-w-0 items-center gap-1.5 font-mono text-[0.6875rem] whitespace-nowrap">
      <Show
        when={props.fence.Title}
        fallback={
          <Show when={hasSpecificIcon(languageFile())} fallback={props.fence.Language}>
            <span
              class="inline-flex"
              aria-label={`Language: ${props.fence.Language}`}
              data-tip={props.fence.Language}
            >
              <FileIcon path={languageFile()} class={CODE_ICON} />
            </span>
          </Show>
        }
      >
        {(title) => (
          <>
            <FileIcon path={title()} class={CODE_ICON} />
            <span class="overflow-hidden text-ellipsis">{title()}</span>
          </>
        )}
      </Show>
    </span>
  );
}

const MermaidDiagram = lazy(() => import("./MermaidDiagram"));

const PlainCode = (props: { text: string }) => (
  <pre>
    <code>{props.text}</code>
  </pre>
);

/** Whether more of the text is coming. */
const StreamingContext = createContext<() => boolean>(() => false);

/** Follows `runShellCommand` in apps/web/src/components/chat/useChatTerminalActions.ts. */
function RunCommandButton(props: { command: string }) {
  const environmentState = useEntity(useProvider(Environment));
  const session = useProvider(ThreadSession);
  const host = useSelect(commandHost, session);
  const dispatch = useDispatch();
  const mayRun = () =>
    host() !== null && sessionGrantsScope(environmentState().Session, AuthTerminalOperateScope);
  const run = async () => {
    const refused = await dispatch(runReplyCommand, session, props.command);
    if (refused != null)
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Couldn't run the command",
          description: refused,
        }),
      );
  };
  return (
    <Show when={mayRun()}>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label="Run in terminal"
        data-tip="Run in terminal"
        onClick={() => void run()}
      >
        <Play class="size-3" />
      </Button>
    </Show>
  );
}

// Follows MarkdownCodeBlock and SuspenseShikiCodeBlock in
// apps/web/src/components/chat/MarkdownCodeBlock.tsx, and MarkdownMermaidCodeBlock.tsx beside it.
function CodeToken(props: ITokenProps) {
  const environment = useProvider(Environment);
  const environmentWordWrap = useSelect(wordWrap, environment);
  const environmentCodeTheme = useSelect(codeTheme, environment);
  const code = () => of<Tokens.Code>(props);
  const fence = createMemo(() => fenceOf(code().lang), {
    equals: (a, b) => a.Language === b.Language && a.Title === b.Title,
  });
  const files = useContext(FileLinkContext);
  const key = useContext(BlockPath);
  const session = key === null ? null : useProvider(ThreadSession);
  const sessionState = session === null ? null : useEntity(session);
  const dispatch = useDispatch();
  const [unkeyedWrap, setUnkeyedWrap] = createSignal<boolean | null>(null);
  const wrapped = () =>
    key === null || sessionState === null
      ? (unkeyedWrap() ?? environmentWordWrap())
      : codeWrapped(sessionState().CodeWrap, key, environmentWordWrap());
  const toggleWrap = () => {
    if (key === null || session === null) setUnkeyedWrap(!wrapped());
    else void dispatch(toggleCodeWrap, session, key, wrapped());
  };
  const wrapLabel = () => (wrapped() ? "Disable line wrap" : "Wrap lines");
  const streaming = useContext(StreamingContext);
  const open = createMemo(() => streaming() && !isSettled(code()));
  const wasOpen = createMemo((held: boolean | undefined) => held === true || open());
  const hasDiagram = createMemo(
    () => fence().Language === "mermaid" && !open() && code().text.trim() !== "",
  );
  const [unkeyedSwitched, setUnkeyedSwitched] = createSignal(false);
  const switched = () =>
    key === null || sessionState === null
      ? unkeyedSwitched()
      : sessionState().SwitchedBlocks[key] === true;
  const toggleView = () => {
    if (key === null || session === null) setUnkeyedSwitched(!switched());
    else void dispatch(toggleBlockView, session, key);
  };
  const finding = useContext(MarkdownFinding);
  const showSourceForMatch = (source: HTMLElement) =>
    source.addEventListener("beforematch", () => {
      if (!switched()) toggleView();
    });
  const sourceLabel = () => (switched() ? "Show diagram" : "Show code");
  const diagram = createMemo(() => hasDiagram() && !switched());
  const drawable = createMemo(
    () =>
      files.replyId() !== null &&
      !files.embedded &&
      !streaming() &&
      /^(?:markdown|md)$/i.test(fence().Language),
  );
  const drawn = createMemo(() => drawable() && switched());
  const drawnLabel = () => (drawn() ? "Show markdown source" : "Show rendered markdown");
  const wanted = createMemo(
    () =>
      !open() && !diagram() && !drawn() && !isPlainLanguage(fence().Language)
        ? { Text: code().text, Language: fence().Language, Scheme: environmentCodeTheme() }
        : null,
    {
      equals: (a, b) =>
        a === b ||
        (a !== null &&
          b !== null &&
          a.Text === b.Text &&
          a.Language === b.Language &&
          a.Scheme === b.Scheme),
    },
  );
  const [loads, setLoads] = createSignal(0);
  const html = createMemo(() => {
    const held = wanted();
    loads();
    return held === null ? null : cachedHighlight(held.Text, held.Language, held.Scheme);
  });
  createEffect(
    () => {
      const held = wanted();
      return held === null || html() !== null ? null : held;
    },
    (held) => {
      if (held === null) return;
      void highlight(held.Text, held.Language, held.Scheme).then(
        () => setLoads((count) => count + 1),
        (error: unknown) => console.warn("Code highlighting failed", error),
      );
    },
  );
  return (
    <div
      class={`chat-markdown-codeblock ${diagram() ? DIAGRAM_BLOCK : CODE_BLOCK}`}
      dir="ltr"
      data-wrap={wrapped() && !drawn() ? "true" : "false"}
      data-language={fence().Language}
      data-highlighted={html() !== null ? "true" : "false"}
      data-tip-hoverable
    >
      <div class="flex items-center justify-between gap-2 pt-1.5 pr-1.5 pl-3 text-[color-mix(in_srgb,var(--foreground)_72%,transparent)] select-none">
        <Show when={!diagram()} fallback={<span />}>
          <CodeTitle fence={fence()} />
        </Show>
        <span class="flex items-center gap-0.5" role="toolbar" aria-label="Code block actions">
          <Show when={hasDiagram()}>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={sourceLabel()}
              data-tip={sourceLabel()}
              onClick={toggleView}
            >
              <Show when={switched()} fallback={<Code class="size-3" />}>
                <Workflow class="size-3" />
              </Show>
            </Button>
          </Show>
          <Show when={!diagram() && !drawn()}>
            <Button
              variant={wrapped() ? "secondary" : "ghost-muted"}
              size="icon-xs"
              aria-pressed={wrapped() ? "true" : "false"}
              aria-label={wrapLabel()}
              data-tip={wrapLabel()}
              onClick={toggleWrap}
            >
              <WrapText class="size-3" />
            </Button>
          </Show>
          <Show
            when={
              files.replyId() !== null && !files.embedded && !streaming() && runnableCommand(code())
            }
          >
            {(command) => <RunCommandButton command={command()} />}
          </Show>
          <Show when={drawable()}>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-pressed={drawn() ? "true" : "false"}
              aria-label={drawnLabel()}
              data-tip={drawnLabel()}
              onClick={toggleView}
            >
              <Show when={drawn()} fallback={<Eye class="size-3" />}>
                <Code2 class="size-3" />
              </Show>
            </Button>
          </Show>
          <CopyButton size="icon-xs" text={code().text} label="Copy code" />
        </span>
      </div>
      <Show
        when={!drawn()}
        fallback={
          <div class="mt-1 border-t border-border/70 bg-background px-3 py-3">
            <Markdown
              text={maskMarkdownFrontmatter(code().text)}
              fromUser={false}
              id={key === null ? undefined : `${key}:drawn`}
              embeddedIn={files.replyId() ?? undefined}
            />
          </div>
        }
      >
        <Show
          when={diagram()}
          fallback={
            <Show
              when={
                wasOpen() && !isPlainLanguage(fence().Language)
                  ? `${environmentCodeTheme()} ${fence().Language}`
                  : undefined
              }
              keyed
              fallback={
                <Show when={html()} fallback={<PlainCode text={code().text} />}>
                  {(markup) => (
                    <div class="[&_:is(pre,.shiki,.diffs)]:bg-transparent!" innerHTML={markup()} />
                  )}
                </Show>
              }
            >
              {(_look) => (
                <StreamedCode
                  text={code().text}
                  language={fence().Language}
                  scheme={environmentCodeTheme()}
                />
              )}
            </Show>
          }
        >
          <Caught fallback={<PlainCode text={code().text} />}>
            <Loading fallback={<PlainCode text={code().text} />}>
              <div class="overflow-x-auto">
                <MermaidDiagram source={code().text} loading={<PlainCode text={code().text} />} />
              </div>
              <Show when={finding()}>
                <pre hidden ref={showSourceForMatch}>
                  {code().text}
                </pre>
              </Show>
            </Loading>
          </Caught>
        </Show>
      </Show>
    </div>
  );
}

const BLOCK: Record<string, Component<ITokenProps>> = {
  paragraph: ParagraphToken,
  heading: HeadingToken,
  blockquote: BlockquoteToken,
  hr: HrToken,
  html: HtmlBlockToken,
  list: ListToken,
  table: TableToken,
  code: CodeToken,
  footnotes: FootnotesToken,
  math: MathToken,
  mathBlock: MathToken,
};

function TopBlock(props: {
  token: Token;
  fromUser: boolean;
  key: string | null;
  /** A previewed file's block that holds raw HTML; null for its other blocks. */
  markup?: string | null | undefined;
  onTask?: ((task: number, checked: boolean) => boolean) | undefined;
}) {
  const toggleTask =
    untrack(() => props.onTask) === undefined
      ? null
      : (item: Tokens.ListItem, checked: boolean) =>
          props.onTask?.(blockTasks(props.token).indexOf(item), checked) === true;
  const html = createMemo(() => {
    if (props.markup !== undefined) return props.markup;
    return !props.fromUser && containsHtml(props.token)
      ? sanitizeHtml(markdownHtml([props.token]))
      : null;
  });
  const blockKey = untrack(() => props.key);
  return (
    <Show
      when={html()}
      fallback={
        <BlockPath value={blockKey}>
          <TaskContext value={toggleTask}>
            <Dynamic component={BLOCK[props.token.type] ?? TextToken} token={props.token} />
          </TaskContext>
        </BlockPath>
      }
    >
      {(markup) => (
        <RawHtml
          class="contents"
          markup={markup()}
          fileLink={(source) => <HtmlFileLink source={source} />}
          image={(source, standalone) => <HtmlImage image={source} standalone={standalone} />}
          onTask={untrack(() => props.onTask)}
        />
      )}
    </Show>
  );
}

export function useFileLinkHost() {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  return createMemo(
    (): IFileLinkHost => {
      const config = environmentState().Replica.Config;
      return {
        WindowsDrivePaths: config?.environment.capabilities.windowsDrivePaths,
        HomeDirectory: config?.homeDirectory,
      };
    },
    {
      equals: (a, b) =>
        a.WindowsDrivePaths === b.WindowsDrivePaths && a.HomeDirectory === b.HomeDirectory,
    },
  );
}

/** What reads the formulas in a text, or null while there are none to draw. */
export function useMathReader(
  text: () => string,
  texDelimiters: boolean,
): () => IMathReader | null {
  const enabled = useSelect(rendersMath, useProvider(Environment));
  const wanted = createMemo(() => enabled() && mayHaveMath(text()));
  const [loads, setLoads] = createSignal(0);
  createEffect(
    () => wanted() && readyMath(texDelimiters) === null,
    (load) => {
      if (!load) return;
      void loadMath().then(
        () => setLoads((count) => count + 1),
        (error: unknown) => console.warn("Math rendering failed to load", error),
      );
    },
  );
  return createMemo(() => {
    loads();
    return wanted() ? readyMath(texDelimiters) : null;
  });
}

export function Markdown(props: {
  text: string;
  fromUser: boolean;
  message?: ISentMessage | undefined;
  /** More of the text is coming. */
  streaming?: boolean | undefined;
  /** The row the text belongs to, which keys state its blocks keep across remounts. */
  id?: string | undefined;
  /** The text is the agent's reply in row `id`, whose links can be from a folder it worked in. */
  reply?: boolean | undefined;
  /** The row of the agent's reply whose Markdown block this text is. Set or unset for the mount. */
  embeddedIn?: string | undefined;
  /** Set for a previewed file. */
  files?: {
    /** Where its links resolve, in place of the thread's workspace. */
    Cwd: string | undefined;
    BaseDir: string | undefined;
    /** Reads `text`. */
    Read: (math: IMathReader | null) => IMarkdownFile;
    /** Follows a `#…` link clicked under `root`. */
    OpenFragment: (href: string, root: Element) => void;
  };
  /** Makes task checkboxes work. Fixed for the mount. False leaves the box as it was. */
  onTask?: ((task: IMarkdownTaskRef, checked: boolean) => boolean) | undefined;
  /** The text is untrusted: nothing in it loads or acts, and links are text. Fixed for the mount. */
  inert?: boolean;
  /** Set for text from a pull request. Fixed for the mount. */
  host?: IHostMarkdown;
  /** The text shows outside any thread, so no workspace resolves its paths. Fixed for the mount. */
  threadless?: boolean;
}) {
  const page = untrack(() => props.host);
  const editsTasks = untrack(() => props.onTask) !== undefined;
  const inert = untrack(() => props.inert) === true;
  const isFile = untrack(() => props.files) !== undefined;
  const streaming = () => props.streaming === true;
  const lex = createMarkdownLexer(props.fromUser, {
    Questions: !isFile && !inert && page === undefined,
    Insights: untrack(() => props.reply) === true,
    Inert: inert,
    Host: page,
  });
  const math = props.fromUser ? () => null : useMathReader(() => props.text, page === undefined);
  const shown = createMemo((): Pick<IMarkdownFile, "Blocks" | "Whole"> & Partial<IMarkdownFile> => {
    if (props.files !== undefined) return props.files.Read(math());
    const { Blocks: blocks, WholeHtml } = lex(props.text, streaming(), math());
    return {
      Blocks: blocks,
      Whole: WholeHtml === null ? null : sanitizeHtml(markdownHtml(WholeHtml)),
    };
  });
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const title = useThreadTitle();
  const fileSession = isFile ? useEntity(useProvider(ThreadSession)) : null;
  const draftThreadId = untrack(() =>
    fileSession === null || fileSession().NewThreadProjectId === null
      ? null
      : fileSession().ThreadId,
  );
  const threadless = draftThreadId !== null || untrack(() => props.threadless) === true;
  const workspaceRoot = threadless ? () => undefined : useWorkspaceRoot();
  const cwd = () => (props.files === undefined ? workspaceRoot() : props.files.Cwd);
  const baseDir = () => (props.files === undefined ? workspaceRoot() : props.files.BaseDir);
  const host = useFileLinkHost();
  const pathsKey = createMemo(() => fileLinkPathsKey(props.text, cwd(), baseDir(), host()));
  const suffixes = createMemo(() => parentSuffixes(pathsKey()));
  const files: IFileLinks = {
    cwd,
    baseDir,
    suffixes,
    host,
    thread: threadless ? null : useEntity(useProvider(OpenThread)),
    draftThreadId,
    // Paths in prose become links only outside one.
    inLink: inert,
    mentions: page !== undefined || (!isFile && !inert && !threadless),
    skills: page === undefined,
    fragments: isFile ? "file" : inert ? null : "message",
    replyId: () => props.embeddedIn ?? (props.reply === true ? (props.id ?? null) : null),
    embedded: untrack(() => props.embeddedIn) !== undefined,
    page,
  };
  const openPullRequestLink = useOpenPullRequestLink(threadless);
  const openIssueLink = useOpenIssueLink(threadless);
  const needsTrackers = useNeedsTrackers(() => props.text);
  let readTrackers: () => IWireTrackerList | null = () => null;
  const browser = useBrowserTab();
  // The browser mustn't follow the link itself: that would put it in the app's own address.
  const openFragment = (event: MouseEvent, root: Element) => {
    const href = (event.target as Element).closest('a[href^="#"]')?.getAttribute("href");
    if (href == null || !isPlainClick(event)) return;
    event.preventDefault();
    if (props.files === undefined) openMessageFragment(href, root);
    else props.files.OpenFragment(href, root);
  };
  const openHtmlWorkflowLink = (event: MouseEvent) => {
    const href = (event.target as Element)
      .closest("[data-workflow-href]")
      ?.getAttribute("data-workflow-href");
    const view = href == null || !isPlainClick(event) ? null : workflowLinkView(href);
    if (view === null) return;
    event.preventDefault();
    void dispatch(openView, environment, view);
  };
  const openHtmlThreadLink = (event: MouseEvent) => {
    const href = (event.target as Element)
      .closest("[data-thread-href]")
      ?.getAttribute("data-thread-href");
    if (href == null) return;
    const target = threadLinkTarget(href, null, environmentState().EnvironmentId, title);
    if (target !== null && "Ref" in target && target.Openable)
      dispatch(openThreadLink, environment, target.Ref.threadId);
  };
  const onClick = (event: MouseEvent) => {
    // Raw HTML's tables and images call this from an element inside the message.
    const root = (event.currentTarget as Element).closest(".chat-markdown");
    // A click in an embedded text bubbles here too, already handled there.
    if (root === null || (event.target as Element).closest(".chat-markdown") !== root) return;
    openHtmlThreadLink(event);
    openHtmlWorkflowLink(event);
    openFragment(event, root);
    const href = (event.target as Element).closest("a[href]")?.getAttribute("href");
    if (href == null) return;
    openPullRequestLink(event, href);
    openIssueLink(event, href, readTrackers());
    if (event.defaultPrevented || files.thread === null || !isPlainClick(event)) return;
    if (!browser.takesLink(href)) return;
    event.preventDefault();
    browser.followLink(href, () => window.open(href, "_blank", "noopener,noreferrer"));
  };
  const [linkMenu, setLinkMenu] = createSignal<ILinkMenu | null>(null);
  const webLinkOf = (event: Event) => {
    // An image, video, chip or embedded text inside this one has already shown its own menu.
    if (event.defaultPrevented) return null;
    const link = (event.target as Element).closest("a[href]");
    return link !== null && isWebUrl(link.getAttribute("href")!) ? link : null;
  };
  const onContextMenu = (event: MouseEvent) => {
    const link = webLinkOf(event);
    if (link === null) return;
    event.preventDefault();
    setLinkMenu({
      Url: link.getAttribute("href")!,
      ...contextMenuPoint(event, link),
      Origin: link,
    });
  };
  const onKeyDown = (event: KeyboardEvent & { readonly currentTarget: Element }) => {
    const link = webLinkOf(event);
    if (link !== null) openContextMenuFromKeyboard(event, link);
  };
  const toggleInWhole = (place: number, checked: boolean) => {
    const tasks = shown().Blocks.flatMap((block, Block) =>
      blockTasks(block).map((_, Task) => ({ Block, Task, Math: math() })),
    );
    const task = tasks[place];
    return task !== undefined && props.onTask?.(task, checked) === true;
  };
  return (
    <MessageContext value={untrack(() => props.message) ?? null}>
      <FileLinkContext value={files}>
        <StreamingContext value={streaming}>
          <Caught fallback={<div class="chat-markdown whitespace-pre-wrap">{props.text}</div>}>
            <Show
              when={shown().Whole !== null}
              fallback={
                <div
                  class="chat-markdown"
                  onClick={onClick}
                  onContextMenu={onContextMenu}
                  onKeyDown={onKeyDown}
                  data-tip-shared
                >
                  <For each={shown().Blocks} keyed={false}>
                    {(token, index) => (
                      <TopBlock
                        token={token()}
                        fromUser={props.fromUser}
                        markup={isFile ? (shown().Markup?.get(token()) ?? null) : undefined}
                        key={props.id === undefined ? null : `${props.id}:${index}`}
                        onTask={
                          editsTasks
                            ? (task, checked) =>
                                props.onTask?.(
                                  { Block: index, Task: task, Math: math() },
                                  checked,
                                ) === true
                            : undefined
                        }
                      />
                    )}
                  </For>
                </div>
              }
            >
              <RawHtml
                class="chat-markdown"
                onClick={onClick}
                onContextMenu={onContextMenu}
                onKeyDown={onKeyDown}
                markup={shown().Whole ?? ""}
                fileLink={(source) => <HtmlFileLink source={source} />}
                image={(source, standalone) => <HtmlImage image={source} standalone={standalone} />}
                onTask={editsTasks ? toggleInWhole : undefined}
              />
            </Show>
            <Show when={!inert && needsTrackers()}>
              <LinkTrackersReader
                onReader={(read) => {
                  readTrackers = read;
                }}
              />
            </Show>
            <Presence when={linkMenu()} keyed>
              {(menu) => (
                <LinkMenu
                  menu={menu()}
                  threadId={files.thread?.().ThreadId ?? null}
                  onClose={() => setLinkMenu(null)}
                />
              )}
            </Presence>
          </Caught>
        </StreamingContext>
      </FileLinkContext>
    </MessageContext>
  );
}
