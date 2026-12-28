import {
  type PreviewStreamControl,
  type PreviewStreamDownload,
  type PreviewStreamFileChooser,
  type PreviewStreamSelectMenu,
  previewStreamControlLabel,
  previewStreamHostSetupMessage,
  uploadPreviewStreamFiles,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Match, onSettled, Show, Switch } from "solid-js";

import { INPUT_SENTINEL } from "./browserInput";
import type { IAgentCursor, IBrowserStream } from "./browserStream";
import { copyText } from "./clipboard";
import { CopyButton } from "./CopyButton";
import { MousePointer2 } from "./icons";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { MenuPopup, MenuRadioGroup, MenuRadioItem } from "./ui/Menu";
import { Presence } from "./ui/Presence";
import { toastManager } from "./ui/toastStore";

const CURSOR_ACTIVE_MS = 700;
const IDLE_CURSOR_OPACITY = 0.35;

/** A browser may refuse a copy that arrives after the key press, but takes one from a click. */
export async function copyPageText(text: string): Promise<void> {
  if (await copyText(text)) return;
  const id = toastManager.add({
    type: "info",
    title: "The page copied text",
    actionProps: {
      children: "Copy",
      onClick: () => {
        toastManager.close(id);
        void copyText(text);
      },
    },
  });
}

export function offerDownload(download: PreviewStreamDownload): void {
  const id = toastManager.add({
    type: "info",
    title: `Downloaded ${download.fileName}`,
    actionProps: {
      children: "Save",
      onClick: () => {
        toastManager.close(id);
        const link = document.createElement("a");
        link.href = download.url;
        link.download = download.fileName;
        link.click();
      },
    },
  });
}

function ControlBar(props: { stream: IBrowserStream; below: boolean }) {
  const control = () => props.stream.control();
  const mine = () => control()?.controller === "you";
  return (
    <div
      class={`visible relative z-20 flex shrink-0 items-center justify-between gap-2 border-border bg-background px-2 py-1 ${props.below ? "order-last border-t" : "border-b"}`}
    >
      <span role="status" class="text-xs text-muted-foreground">
        {previewStreamControlLabel(control())}
      </span>
      <Show when={control()?.canOperate}>
        <Button
          variant="outline"
          size="xs"
          disabled={control()?.controller === "another-viewer"}
          onClick={() => props.stream.send({ type: mine() ? "releaseControl" : "takeControl" })}
        >
          {mine() ? "Release control" : "Take control"}
        </Button>
      </Show>
    </div>
  );
}

// Follows AgentCursorMark in apps/web/src/components/preview/AgentBrowserCursor.tsx.
function AgentCursor(props: { cursor: IAgentCursor }) {
  const [faded, setFaded] = createSignal<number | null>(null);
  createEffect(
    () => props.cursor.Sequence,
    (sequence) => {
      const timer = setTimeout(() => setFaded(sequence), CURSOR_ACTIVE_MS);
      return () => clearTimeout(timer);
    },
  );
  return (
    <div
      class="pointer-events-none absolute top-0 left-0 z-40 transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none"
      style={{
        opacity: faded() === props.cursor.Sequence ? IDLE_CURSOR_OPACITY : 1,
        transform: `translate3d(${props.cursor.Left}px, ${props.cursor.Top}px, 0)`,
      }}
      aria-hidden="true"
      data-agent-browser-cursor
    >
      <Show when={props.cursor.Phase === "click" && props.cursor.Sequence} keyed>
        <span class="absolute top-0.5 left-0.5 size-4 animate-status-ping rounded-full bg-primary/25 motion-reduce:animate-none" />
      </Show>
      <MousePointer2 class="relative size-5 -translate-x-0.5 -translate-y-0.5 fill-background stroke-2 text-primary drop-shadow-sm" />
    </div>
  );
}

function PageSelect(props: { stream: IBrowserStream }) {
  const close = () => props.stream.setSelectMenu(null);
  return (
    <Presence when={props.stream.selectMenu()} keyed>
      {(menu) => {
        const held: PreviewStreamSelectMenu = menu();
        return (
          <MenuPopup
            anchor={props.stream.selectAnchor(held)}
            align="start"
            sideOffset={0}
            label="Page select options"
            onClose={close}
          >
            <MenuRadioGroup
              value={String(held.selectedIndex)}
              onValueChange={(index) =>
                props.stream.send({ type: "selectMenu", id: held.id, index: Number(index) })
              }
            >
              <For each={held.options}>
                {(option, index) => (
                  <MenuRadioItem value={String(index())} disabled={option.disabled} closeOnClick>
                    {option.label}
                  </MenuRadioItem>
                )}
              </For>
            </MenuRadioGroup>
          </MenuPopup>
        );
      }}
    </Presence>
  );
}

function PageCard(props: { label: string; children: JSX.Element }) {
  return (
    <div
      class="absolute inset-x-2 top-2 z-10 flex flex-col gap-2 rounded-lg border border-border bg-background p-3 shadow-lg"
      role="dialog"
      aria-label={props.label}
    >
      {props.children}
    </div>
  );
}

function FileChooser(props: { stream: IBrowserStream; chooser: PreviewStreamFileChooser }) {
  const [sending, setSending] = createSignal(false);
  let field: HTMLInputElement | undefined;
  const answer = async (files: readonly File[]) => {
    const { chooser, stream } = props;
    setSending(true);
    try {
      await uploadPreviewStreamFiles(chooser, files);
      stream.setChooser((held) => (held === chooser ? null : held));
    } catch (error) {
      toastManager.add({
        type: "error",
        title: "Could not send the files to the page",
        ...(error instanceof Error && { description: error.message }),
      });
    }
    setSending(false);
  };
  return (
    <PageCard label="Choose files for the page">
      <p class="text-sm">
        {props.chooser.multiple ? "The page asks for files." : "The page asks for a file."}
      </p>
      <input
        ref={(element) => {
          field = element;
        }}
        type="file"
        class="hidden"
        multiple={props.chooser.multiple}
        accept={props.chooser.accept}
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          if (files.length > 0) void answer(files);
        }}
      />
      <div class="flex justify-end gap-2">
        <Button variant="outline" size="sm" disabled={sending()} onClick={() => void answer([])}>
          Cancel
        </Button>
        <Button size="sm" disabled={sending()} onClick={() => field?.click()}>
          {props.chooser.multiple ? "Choose files" : "Choose file"}
        </Button>
      </div>
    </PageCard>
  );
}

type IDialog = NonNullable<PreviewStreamControl["dialog"]>;

function SignInFields(props: { stream: IBrowserStream }) {
  let user: HTMLInputElement | undefined;
  onSettled(() => {
    if (props.stream.pageFocused()) user?.focus({ preventScroll: true });
  });
  return (
    <>
      <Input
        ref={(element) => {
          user = element;
        }}
        aria-label="Username"
        placeholder="Username"
        autocomplete="off"
        value={props.stream.reply()}
        onInput={(event) => props.stream.setReply(event.currentTarget.value)}
      />
      <Input
        aria-label="Password"
        placeholder="Password"
        type="password"
        autocomplete="off"
        value={props.stream.password()}
        onInput={(event) => props.stream.setPassword(event.currentTarget.value)}
      />
    </>
  );
}

function PageDialog(props: { stream: IBrowserStream; dialog: IDialog }) {
  const answer = (accept: boolean) => {
    const { dialog, stream } = props;
    const challenge =
      dialog.authChallengeId === undefined ? {} : { authChallengeId: dialog.authChallengeId };
    if (!accept) stream.send({ type: "dialog", accept, ...challenge });
    else
      stream.send({
        type: "dialog",
        accept,
        ...(dialog.type === "prompt" ? { promptText: stream.reply() } : {}),
        ...(dialog.type === "auth"
          ? { ...challenge, username: stream.reply(), password: stream.password() }
          : {}),
      });
  };
  return (
    <PageCard label="Browser dialog">
      <p class="text-sm break-words">{props.dialog.message}</p>
      <Show
        when={props.stream.control()?.controller === "you"}
        fallback={<p class="text-xs text-muted-foreground">Take control to respond.</p>}
      >
        <Show when={props.dialog.type === "prompt"}>
          <Input
            aria-label="Dialog response"
            value={props.stream.reply()}
            onInput={(event) => props.stream.setReply(event.currentTarget.value)}
          />
        </Show>
        <Show when={props.dialog.type === "auth"}>
          <SignInFields stream={props.stream} />
        </Show>
        <div class="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => answer(false)}>
            Dismiss
          </Button>
          <Button size="sm" onClick={() => answer(true)}>
            Accept
          </Button>
        </div>
      </Show>
    </PageCard>
  );
}

function StreamProblem(props: { stream: IBrowserStream }) {
  const problem = () => props.stream.problem();
  const setup = () => {
    const held = problem();
    return held?.Kind === "setup" ? held.Setup : null;
  };
  const text = () => {
    const held = problem();
    if (held === null) return "";
    if (held.Kind === "setup") return previewStreamHostSetupMessage(held.Setup);
    return held.Kind === "unavailable" ? held.Message : "Browser connection was refused.";
  };
  return (
    <Show when={problem() !== null}>
      {/* An empty or unreachable page hides the stream, but not the way to start it again. */}
      <div class="visible absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-background p-4 text-center">
        <p role="alert" class="max-w-sm text-sm text-muted-foreground">
          {text()}
        </p>
        <Show when={setup()}>
          {(held) => (
            <div class="flex w-full max-w-md items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-left font-mono text-sm">
              <span class="min-w-0 truncate" dir="ltr">
                <span class="mr-2 text-muted-foreground">$</span>
                {held().command}
              </span>
              <CopyButton text={held().command} label="Copy command" size="icon-xs" />
            </div>
          )}
        </Show>
        <Button variant="outline" size="sm" onClick={() => props.stream.retry()}>
          {problem()?.Kind === "refused" ? "Reconnect" : "Try again"}
        </Button>
      </div>
    </Show>
  );
}

// Follows apps/web/src/browser/ServerBrowserSurface.tsx.
/** The page a server browser tab shows, with the controls and questions that come with it. */
export function BrowserPage(props: {
  stream: IBrowserStream;
  pdfUrl: string | null;
  /** Who has control shows under the page, not above it. */
  controlBelow?: boolean;
  /** What covers the page, clear of the control bar. */
  children?: JSX.Element;
}) {
  const stream = () => props.stream;
  const input = () => props.stream.input;
  const mine = () => stream().control()?.controller === "you";
  const dialog = () => stream().control()?.dialog ?? null;
  const onPointer = (event: PointerEvent) => input().onPointer(event);
  return (
    <div
      class="absolute inset-0 flex h-full w-full flex-col overflow-hidden"
      onMouseUp={(event) => input().onMouseUp(event)}
    >
      <ControlBar stream={stream()} below={props.controlBelow === true} />
      <div ref={props.stream.boxRef} class="relative min-h-0 flex-1">
        <Show when={props.pdfUrl}>
          {(url) => (
            <embed
              src={url()}
              type="application/pdf"
              title="PDF document"
              class="absolute inset-0 z-10 size-full border-0"
            />
          )}
        </Show>
        {props.children}
        <canvas
          ref={props.stream.canvasRef}
          class="block size-full touch-none object-contain"
          onPointerDown={onPointer}
          onPointerMove={onPointer}
          onPointerUp={onPointer}
          onPointerCancel={onPointer}
          onMouseDown={(event) => event.preventDefault()}
          onContextMenu={(event) => event.preventDefault()}
        />
        <Show when={props.pdfUrl === null && !mine() && stream().cursor()}>
          {(cursor) => <AgentCursor cursor={cursor()} />}
        </Show>
        {/* Pinned to the corner so focusing it doesn't scroll, at 16px so iOS doesn't zoom. */}
        <textarea
          ref={props.stream.fieldRef}
          aria-label="Browser page"
          aria-description="Press Shift+Escape to leave the browser page."
          autocapitalize="off"
          autocomplete="off"
          autocorrect="off"
          spellcheck={false}
          disabled={props.pdfUrl !== null || !mine()}
          class="sr-only top-0 left-0 text-base"
          onFocus={() => input().keyboard.reset()}
          onBlur={() => input().keyboard.release()}
          onKeyDown={(event) => input().keyboard.onKeyDown(event)}
          onKeyUp={(event) => input().keyboard.onKeyUp(event)}
          onInput={(event) => input().keyboard.onInput(event)}
          onCompositionEnd={(event) => input().keyboard.onCompositionEnd(event)}
          onCopy={(event) => input().keyboard.onCopy(event)}
          onCut={(event) => input().keyboard.onCut(event)}
          onPaste={(event) => input().keyboard.onPaste(event)}
        >
          {INPUT_SENTINEL}
        </textarea>
        <PageSelect stream={stream()} />
        <Show when={stream().stalled() && props.pdfUrl === null && dialog()?.type !== "auth"}>
          <div class="absolute inset-0 flex items-center justify-center bg-background p-4 text-center">
            <p role="alert" class="max-w-sm text-sm text-muted-foreground">
              The server's browser loaded this page but is not drawing it. Try reloading, or open
              the page in a browser on this computer.
            </p>
          </div>
        </Show>
        <Switch>
          <Match when={dialog()}>
            {(held) => <PageDialog stream={stream()} dialog={held()} />}
          </Match>
          <Match when={mine() && stream().chooser()} keyed>
            {(chooser) => <FileChooser stream={stream()} chooser={chooser} />}
          </Match>
        </Switch>
      </div>
      <StreamProblem stream={stream()} />
    </div>
  );
}
