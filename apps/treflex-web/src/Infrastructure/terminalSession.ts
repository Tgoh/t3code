import {
  EnvironmentRegistry,
  type EnvironmentSupervisor,
} from "@t3tools/client-runtime/connection";
import { request, subscribeDynamicWithSession } from "@t3tools/client-runtime/rpc";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type TerminalAttachStreamEvent,
  type TerminalSessionStatus,
  WS_METHODS,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { projectScriptRuntimeEnv } from "@t3tools/shared/projectScripts";
import { TERMINAL_PALETTES } from "@t3tools/shared/terminalOutput";
import {
  collectWrappedTerminalLinkLine,
  isTerminalUrl,
  type TerminalLinkKind,
  type WrappedTerminalLinkLine,
} from "@t3tools/terminal-ghostty/links";
import type { ILink } from "@xterm/xterm";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { ResourceImplementation } from "treflex";

import type { IColorScheme } from "../colorScheme";
import { errorText } from "../errorText";
import { fontStack, type ITerminalFont } from "../terminalFont";
import { terminalKeyData } from "../terminalKeys";
import {
  existingPathLinks,
  type ITerminalLinkReading,
  terminalLinks,
  terminalMetadataPath,
} from "../terminalLinks";
import { type ITerminalSelection, terminalSelection } from "../terminalSelection";
import { connectionRuntime } from "./connection";
import { failureText, followLive } from "./followItems";

export type ITerminalStatus = TerminalSessionStatus | "closed";

export interface ITerminalMount {
  focus: boolean;
  /** Keys the app's shortcuts take from the emulator, such as split and close. */
  passKey: (event: KeyboardEvent) => boolean;
  windowsHost: () => boolean;
  /** The host path or `file://` URL a path in the output names, or null while this session can't open one. */
  resolvePath: (text: string) => string | null;
  /** `outside` when Ctrl or Cmd was held, which keeps a web link out of the app's own browser. */
  openLink: (kind: TerminalLinkKind, text: string, outside: boolean) => void;
  openFind: () => void;
  findResults: (index: number, count: number) => void;
}

export interface ITerminalView {
  mount(element: HTMLElement, options: ITerminalMount): () => void;
  /** "typed" grows the current match as the query lengthens, where "next" moves past it. */
  find(query: string, direction: "typed" | "next" | "previous"): void;
  clearFind(): void;
  selection(): ITerminalSelection | null;
  clearSelection(): void;
  /** The selection just as the emulator copies it. */
  selectedText(): string;
  selectAll(): void;
  scrollToBottom(): void;
  /** Types `text` into the shell, marked as a paste for a program that asks for that. */
  paste(text: string): void;
  /** Shows a message of the app's among the output, on this screen only. */
  print(message: string): void;
  /** Whether the program in the shell gets this click, as one that tracks the mouse does. */
  takesMouse(event: MouseEvent): boolean;
  focus(): void;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    terminalSession: {
      params: {
        EnvironmentId: string;
        ThreadId: string;
        TerminalId: string;
        Cwd: string;
        WorktreePath: string | null;
        ProjectRoot: string;
        /** Shows the shell as the server has it, and never starts a finished one again. */
        Adopted: boolean;
      };
      message: { Status: ITerminalStatus; Error: string | null };
      methods: { setLook(scheme: IColorScheme, font: ITerminalFont): void; focus(): void };
      value: ITerminalView;
    };
  }
}

// The search addon takes #RRGGBB only, so these can't follow the theme's tokens.
const FIND_DECORATIONS = {
  matchBackground: "#a16207",
  matchOverviewRuler: "#a16207",
  activeMatchBackground: "#ea580c",
  activeMatchColorOverviewRuler: "#ea580c",
};

// The sequences xterm answers through onData, as its InputHandler registers them.
const CSI_QUERIES = [
  { final: "c" },
  { prefix: ">", final: "c" },
  { final: "n" },
  { prefix: "?", final: "n" },
  { final: "t" },
  { intermediates: "$", final: "p" },
  { prefix: "?", intermediates: "$", final: "p" },
];
const OSC_COLOR_QUERIES = [4, 10, 11, 12];

interface IGrid {
  cols: number;
  rows: number;
}

const sameGrid = (left: IGrid | null, right: IGrid | null) =>
  left?.cols === right?.cols && left?.rows === right?.rows;

// terminal.write takes at most 65,536 characters.
const WRITE_CHUNK = 60_000;

function nextChunk(input: string): string {
  const end = Math.min(input.length, WRITE_CHUNK);
  const code = input.charCodeAt(end - 1);
  const splitsSurrogate = end < input.length && code >= 0xd800 && code <= 0xdbff;
  return input.slice(0, splitsSurrogate ? end - 1 : end);
}

// The tokens are var() chains, which getPropertyValue returns unresolved and xterm can't parse.
export function terminalTheme(scheme: IColorScheme) {
  const probe = document.createElement("div");
  document.body.append(probe);
  const read = (token: string) => {
    probe.style.color = `var(${token})`;
    return getComputedStyle(probe).color;
  };
  const [
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack,
    brightRed,
    brightGreen,
    brightYellow,
    brightBlue,
    brightMagenta,
    brightCyan,
    brightWhite,
  ] = TERMINAL_PALETTES[scheme];
  const theme = {
    background: read("--terminal-background"),
    foreground: read("--terminal-foreground"),
    cursor: read("--terminal-cursor"),
    selectionBackground: read("--terminal-selection-background"),
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack,
    brightRed,
    brightGreen,
    brightYellow,
    brightBlue,
    brightMagenta,
    brightCyan,
    brightWhite,
  };
  probe.remove();
  return theme;
}

export const terminalSession: ResourceImplementation<"terminalSession"> = async (params, r) => {
  // Methods register only before the first await, so a look that arrives while xterm loads waits here.
  let scheme: IColorScheme = "light";
  let font: ITerminalFont = { Family: "", Size: DEFAULT_CLIENT_SETTINGS.fontSizeTerminal };
  let applyLook = () => {};
  let focus = () => {};
  r.methods({
    setLook: (_ctx, nextScheme, nextFont) => {
      scheme = nextScheme;
      font = nextFont;
      applyLook();
    },
    focus: () => focus(),
  });
  const [{ Terminal }, { FitAddon }, { SearchAddon }] = await Promise.all([
    import("@xterm/xterm"),
    import("@xterm/addon-fit"),
    import("@xterm/addon-search"),
    import("@xterm/xterm/css/xterm.css"),
  ]);
  const fontFamily = () =>
    fontStack(
      font.Family,
      getComputedStyle(document.documentElement).getPropertyValue("--font-mono-default"),
    );
  const terminal = new Terminal({
    // The search addon's match highlights are decorations, which xterm still calls proposed.
    allowProposedApi: true,
    cursorBlink: false,
    disableStdin: true,
    fontFamily: fontFamily(),
    fontSize: font.Size,
    // On a Mac it's on by default, and a right-click would replace what the menu is opened for.
    rightClickSelectsWord: false,
    scrollback: 10_000,
    theme: terminalTheme(scheme),
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  const search = new SearchAddon();
  terminal.loadAddon(search);
  let mountOptions: ITerminalMount | null = null;
  search.onDidChangeResults(({ resultIndex, resultCount }) =>
    mountOptions?.findResults(resultIndex, resultCount),
  );
  focus = () => terminal.focus();

  const ids = { threadId: params.ThreadId, terminalId: params.TerminalId };
  const environmentId = EnvironmentId.make(params.EnvironmentId);
  let status: ITerminalStatus = "starting";
  const accepting = () => status === "starting" || status === "running";
  const setStatus = (next: ITerminalStatus) => {
    status = next;
    terminal.options.disableStdin = !accepting();
    void r.emit({ Status: next, Error: null });
  };

  let input: Array<{ data: string; reply: boolean }> = [];
  let resize: IGrid | null = null;
  let pumping = false;
  const rpc = <A, E>(effect: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>) =>
    connectionRuntime.runPromise(
      EnvironmentRegistry.EnvironmentRegistry.pipe(
        Effect.flatMap((registry) => registry.run(environmentId, effect)),
      ),
    );

  const holdsMod = (event: MouseEvent) => event.ctrlKey || event.metaKey;
  const takesMouse = (event: MouseEvent) =>
    terminal.modes.mouseTrackingMode !== "none" && !event.shiftKey && !holdsMod(event);
  // Follows the pointer handling in packages/terminal-ghostty/src/surface.ts, where a plain click or
  // tap opens a link, and a drag, a double click or a held Shift selects its text.
  const picksLink = (event: MouseEvent) =>
    !event.shiftKey && event.detail <= 1 && !terminal.hasSelection() && !takesMouse(event);

  const lineAt = (lineNumber: number) =>
    collectWrappedTerminalLinkLine(lineNumber, (index) => terminal.buffer.active.getLine(index));
  const drawnLinks = (
    kind: TerminalLinkKind,
    line: WrappedTerminalLinkLine,
    lineNumber: number,
    readings: ITerminalLinkReading[],
  ): ILink[] | undefined => {
    const at = (offset: number) => {
      const segment = line.segments.find((held) => offset < held.endIndex) ?? line.segments.at(-1)!;
      return { x: offset - segment.startIndex + 1, y: segment.bufferLineNumber };
    };
    const links = readings
      .map((reading) => ({
        range: { start: at(reading.Start), end: at(Math.max(reading.Start, reading.End - 1)) },
        text: reading.Text,
        decorations: { pointerCursor: true, underline: true },
        activate: (event: MouseEvent) => {
          if (picksLink(event)) mountOptions?.openLink(kind, reading.Text, holdsMod(event));
        },
      }))
      .filter((link) => link.range.start.y <= lineNumber && link.range.end.y >= lineNumber);
    return links.length === 0 ? undefined : links;
  };
  terminal.registerLinkProvider({
    provideLinks(lineNumber, callback) {
      const line = lineAt(lineNumber);
      if (line === null) return callback(undefined);
      const urls = terminalLinks(line.text)
        .filter((link) => link.Kind === "url")
        .map((link) => link.Readings[0]!);
      callback(drawnLinks("url", line, lineNumber, urls));
    },
  });
  const kindsOf = async (paths: string[]) => {
    const found = await rpc(request(WS_METHODS.filesystemGetMetadata, { paths }));
    return found.entries.map((entry) => entry?.kind ?? null);
  };
  // For links a program marks itself (OSC 8). xterm's own handler asks in a browser dialog.
  terminal.options.linkHandler = {
    allowNonHttpProtocols: true,
    activate: (event, text) => {
      if (!picksLink(event)) return;
      const outside = holdsMod(event);
      if (isTerminalUrl(text)) {
        mountOptions?.openLink("url", text, outside);
        return;
      }
      const path = terminalMetadataPath(mountOptions?.resolvePath(text) ?? "");
      if (path === null) return;
      kindsOf([path])
        .catch(() => [])
        .then(([kind]) => {
          if (kind === "file" || kind === "directory")
            mountOptions?.openLink("path", text, outside);
        });
    },
  };
  let pathsAsked = 0;
  terminal.registerLinkProvider({
    provideLinks(lineNumber, callback) {
      pathsAsked += 1;
      const asked = pathsAsked;
      const line = lineAt(lineNumber);
      if (line === null) return callback(undefined);
      existingPathLinks(line.text, (text) => mountOptions?.resolvePath(text) ?? null, kindsOf)
        .catch(() => [])
        .then((readings) => {
          // xterm files a late answer under whichever line the pointer is on by then.
          if (asked === pathsAsked) callback(drawnLinks("path", line, lineNumber, readings));
        });
    },
  });

  const sendNext = (): Promise<unknown> => {
    if (resize !== null) {
      const size = resize;
      resize = null;
      return rpc(request(WS_METHODS.terminalResize, { ...ids, ...size }));
    }
    const { data: held, reply } = input[0]!;
    const data = nextChunk(held);
    if (data.length === held.length) input.shift();
    else input[0] = { data: held.slice(data.length), reply };
    return rpc(
      request(WS_METHODS.terminalWrite, { ...ids, data, ...(reply ? { reply: true } : {}) }),
    );
  };
  // One request at a time keeps keystrokes in order and coalesces what arrives during a round trip.
  const pump = async () => {
    if (pumping) return;
    pumping = true;
    while (!r.signal.aborted && (resize !== null || input.length > 0)) {
      await sendNext().catch((error: unknown) => {
        void r.emit({
          Status: status,
          Error: errorText(error),
        });
      });
    }
    pumping = false;
  };

  // History can hold the shell's own queries (ConPTY asks for the cursor position). Replaying them
  // makes the emulator answer, which would type the answers into the live shell.
  let replays = 0;
  // Every client showing a shell answers its queries, and the server passes on one client's
  // answers, which it knows by their mark. xterm answers in the same step it parses the query, so
  // the mark is off again before a key can arrive.
  let answering = false;
  const markAnswer = () => {
    if (!answering) {
      answering = true;
      queueMicrotask(() => {
        answering = false;
      });
    }
    return false;
  };
  for (const query of CSI_QUERIES) terminal.parser.registerCsiHandler(query, markAnswer);
  for (const query of OSC_COLOR_QUERIES) terminal.parser.registerOscHandler(query, markAnswer);
  terminal.parser.registerDcsHandler({ intermediates: "$", final: "q" }, markAnswer);
  terminal.onData((data) => {
    if (replays > 0) return;
    const last = input.at(-1);
    if (last?.reply === answering) last.data += data;
    else input.push({ data, reply: answering });
    void pump();
  });

  let replied = false;
  /** What this pane has room for, and what the server last heard of it. */
  let fitted: IGrid | null = null;
  let reported: IGrid | null = null;
  /** The shell's own grid: the smallest of the clients showing it, on each axis. */
  let shared: IGrid | null = null;
  const draw = () => {
    if (fitted === null) return;
    const limit = accepting() && shared !== null ? shared : fitted;
    const cols = Math.min(limit.cols, fitted.cols);
    const rows = Math.min(limit.rows, fitted.rows);
    if (cols !== terminal.cols || rows !== terminal.rows) terminal.resize(cols, rows);
  };
  // The attach carries the grid, and a resize ahead of it fails on a shell that doesn't exist yet.
  const report = () => {
    if (!replied || !accepting() || sameGrid(reported, fitted)) return;
    reported = fitted;
    resize = fitted;
    void pump();
  };
  const measure = () => {
    const room = fit.proposeDimensions();
    if (room === undefined || !Number.isFinite(room.cols) || !Number.isFinite(room.rows)) return;
    fitted = { cols: room.cols, rows: room.rows };
    draw();
    report();
  };
  applyLook = () => {
    terminal.options.theme = terminalTheme(scheme);
    terminal.options.fontFamily = fontFamily();
    terminal.options.fontSize = font.Size;
    measure();
  };
  const share = (grid: { cols?: number | undefined; rows?: number | undefined }) => {
    if (grid.cols === undefined || grid.rows === undefined) return;
    shared = { cols: grid.cols, rows: grid.rows };
    draw();
  };
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown" || !(event.ctrlKey || event.metaKey || event.altKey)) return true;
    const key = event.key.toLowerCase();
    // Windows Terminal's find is Ctrl+Shift+F, which leaves the shell its Ctrl+F.
    const mac = isMacPlatform(navigator.platform);
    if (key === "f" && (mac ? event.metaKey && !event.shiftKey : event.ctrlKey && event.shiftKey)) {
      event.preventDefault();
      mountOptions?.openFind();
      return false;
    }
    if (mountOptions?.passKey(event) === true) return false;
    const data = terminalKeyData(event, {
      Platform: navigator.platform,
      WindowsHost: mountOptions?.windowsHost() === true,
      AlternateScreen: terminal.buffer.active.type === "alternate",
    });
    if (data !== null) {
      event.preventDefault();
      terminal.input(data);
      return false;
    }
    if (event.shiftKey || event.altKey) return true;
    // False hands the key to the browser, whose copy and paste events the emulator listens for.
    // Otherwise Ctrl+V sends ^V and Ctrl+C can't copy a selection.
    return !(key === "v" || (key === "c" && terminal.hasSelection()));
  });

  let markMounted!: () => void;
  const mounted = new Promise<void>((resolve) => {
    markMounted = resolve;
  });
  r.expose(
    {
      mount(element, options) {
        mountOptions = options;
        if (terminal.element === undefined) terminal.open(element);
        else element.append(terminal.element);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        if (options.focus) terminal.focus();
        markMounted();
        return () => {
          observer.disconnect();
          if (mountOptions === options) mountOptions = null;
        };
      },
      find(query, direction) {
        if (query === "") {
          search.clearDecorations();
          mountOptions?.findResults(-1, 0);
          return;
        }
        const options = { decorations: FIND_DECORATIONS };
        if (direction === "previous") search.findPrevious(query, options);
        else search.findNext(query, { ...options, incremental: direction === "typed" });
      },
      clearFind() {
        search.clearDecorations();
        terminal.clearSelection();
      },
      selection() {
        const range = terminal.getSelectionPosition();
        if (range === undefined) return null;
        const { start, end } = range;
        const rows: string[] = [];
        for (let y = start.y; y <= end.y; y += 1) {
          const line = terminal.buffer.active.getLine(y);
          const from = y === start.y ? start.x : 0;
          rows.push(line?.translateToString(true, from, y === end.y ? end.x : undefined) ?? "");
        }
        return terminalSelection(terminal.getSelection(), start.y, rows);
      },
      clearSelection() {
        terminal.clearSelection();
      },
      selectedText() {
        return terminal.getSelection();
      },
      selectAll() {
        terminal.selectAll();
      },
      scrollToBottom() {
        terminal.scrollToBottom();
      },
      paste(text) {
        terminal.paste(text);
      },
      print(message) {
        terminal.write(`\r\n[terminal] ${message}\r\n`);
      },
      takesMouse,
      focus() {
        terminal.focus();
      },
    },
    () => terminal.dispose(),
  );
  await mounted;

  const replay = (
    snapshot: Extract<TerminalAttachStreamEvent, { type: "snapshot" }>["snapshot"],
  ) => {
    replays += 1;
    terminal.reset();
    setStatus(snapshot.status);
    share(snapshot);
    terminal.write(snapshot.history, () => {
      replays -= 1;
    });
    report();
  };

  const events = subscribeDynamicWithSession(
    WS_METHODS.terminalAttach,
    () =>
      Effect.sync(() => {
        reported = fitted ?? { cols: terminal.cols, rows: terminal.rows };
        return {
          ...ids,
          cwd: params.Cwd,
          worktreePath: params.WorktreePath,
          ...reported,
          env: projectScriptRuntimeEnv({
            project: { cwd: params.ProjectRoot },
            worktreePath: params.WorktreePath,
          }),
          ...(replied || params.Adopted ? { resume: true } : { restartIfNotRunning: true }),
        };
      }),
    {
      onExpectedFailure: (cause) =>
        Effect.sync(() => {
          status = "error";
          terminal.options.disableStdin = true;
          void r.emit({ Status: "error", Error: failureText(cause) });
        }),
    },
  ).pipe(Stream.map(([, event]) => event));
  return followLive(r, params.EnvironmentId, events, (event) =>
    Effect.sync(() => {
      replied = true;
      switch (event.type) {
        case "snapshot":
        case "restarted":
          replay(event.snapshot);
          return;
        case "output":
          terminal.write(event.data);
          if (status === "starting") setStatus("running");
          return;
        case "cleared":
          terminal.reset();
          return;
        case "exited":
          terminal.write("\r\n[process exited]\r\n");
          setStatus("exited");
          return;
        case "closed":
          setStatus("closed");
          return;
        case "error":
          void r.emit({ Status: status, Error: event.message });
          return;
        case "activity":
          share(event);
          return;
        default:
          event satisfies never;
      }
    }),
  );
};
