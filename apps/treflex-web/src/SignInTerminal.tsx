// Follows apps/web/src/components/settings/ProviderAuthTerminal.tsx, on this client's xterm.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { isWebUrl } from "@t3tools/shared/url";
import { createEffect, createSignal, onCleanup } from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { terminalTheme } from "./Infrastructure/terminalSession";
import { colorScheme } from "./Preferences";
import type { ITerminalResponse } from "./ProviderSetup";
import { terminalLinks } from "./terminalLinks";

const CHUNK = 4_096;

/** A provider's own sign-in command, running on the server. */
export default function SignInTerminal(props: {
  /** The end of what it has printed. */
  output: string;
  /** How much it has printed in all, which `output` is the tail of. */
  offset: number;
  /** Answers whether the server took it. */
  onResponse: (response: ITerminalResponse) => Promise<boolean>;
}) {
  const scheme = useSelect(colorScheme, useProvider(Environment));
  const [host, setHost] = createSignal<HTMLDivElement>();
  let queue: ITerminalResponse[] = [];
  let sending = false;
  const send = async (response: ITerminalResponse) => {
    for (let at = 0; at < Math.max(1, response.data.length); at += CHUNK) {
      queue.push({ ...response, data: response.data.slice(at, at + CHUNK) });
    }
    if (sending) return;
    sending = true;
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (!(await props.onResponse(next))) queue = [];
    }
    sending = false;
  };

  const terminal = new Terminal({
    cursorBlink: false,
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono"),
    fontSize: 13,
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.registerLinkProvider({
    provideLinks(row, callback) {
      const text = terminal.buffer.active.getLine(row - 1)?.translateToString(true) ?? "";
      callback(
        terminalLinks(text)
          .filter((link) => link.Kind === "url")
          .map((link) => ({
            range: { start: { x: link.Start + 1, y: row }, end: { x: link.End, y: row } },
            text: link.Readings[0]!.Text,
            activate: () => {
              const url = link.Readings[0]!.Text;
              if (isWebUrl(url)) window.open(url, "_blank", "noopener,noreferrer");
            },
          })),
      );
    },
  });
  // Tab keeps moving focus, or the keyboard couldn't leave the terminal.
  terminal.attachCustomKeyEventHandler((event) => event.key !== "Tab");
  let replaying = 0;
  terminal.onData((data) => {
    if (replaying === 0) void send({ type: "terminal", data });
  });
  terminal.onBinary((data) => void send({ type: "terminal", data, binary: true }));
  terminal.onResize(
    ({ cols, rows }) => void send({ type: "terminal", data: "", size: { cols, rows } }),
  );
  onCleanup(() => terminal.dispose());

  createEffect(host, (element) => {
    if (element === undefined) return;
    terminal.open(element);
    fit.fit();
    void send({ type: "terminal", data: "", size: { cols: terminal.cols, rows: terminal.rows } });
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(element);
    return () => observer.disconnect();
  });
  createEffect(scheme, (next) => {
    terminal.options.theme = terminalTheme(next);
  });
  let written = 0;
  createEffect(
    () => ({ output: props.output, offset: props.offset }),
    ({ output, offset }) => {
      const added = offset - written;
      written = offset;
      if (added === 0) return;
      if (added > 0 && added <= output.length) {
        terminal.write(output.slice(-added));
        return;
      }
      // A replay repeats the command's own queries, whose answers would be typed into it again.
      replaying += 1;
      terminal.reset();
      terminal.write(output, () => {
        replaying -= 1;
      });
    },
  );
  return (
    <div
      ref={setHost}
      aria-label="Provider sign-in terminal"
      class="relative h-64 overflow-hidden rounded-md border border-border bg-(--terminal-background) p-1"
    />
  );
}
