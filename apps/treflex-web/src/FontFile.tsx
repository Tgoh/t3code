import type { AssetResource } from "@t3tools/contracts";
import { createEffect, createSignal, Match, Switch, untrack } from "solid-js";
import { useProvider, useSelect } from "treflex-solid";

import Environment from "./Environment";
import { SurfaceFailure, SurfaceLoading, useSignedMedia } from "./fileSurface";
import { pageTheme } from "./HtmlRender";
import { colorScheme } from "./Preferences";

// Follows apps/web/src/components/files/FontViewer.tsx, fontViewer.html and fontViewer.css.

const MAX_FONT_BYTES = 10 * 1024 * 1024;
const LOAD_TIMEOUT_MS = 30_000;
const TOO_LARGE = { Refused: "Font previews are limited to 10 MB." };

async function readFont(
  src: string,
  signal: AbortSignal,
): Promise<{ Data: string } | { Refused: string }> {
  const response = await fetch(src, { signal });
  if (!response.ok) return { Refused: "The font could not be loaded." };
  if (Number(response.headers.get("content-length")) > MAX_FONT_BYTES) return TOO_LARGE;
  const reader = response.body?.getReader();
  if (reader === undefined) return { Refused: "The font is unavailable." };
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_FONT_BYTES) return TOO_LARGE;
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const blob = new Blob(chunks);
  await new FontFace("file-preview", await blob.arrayBuffer()).load();
  return new Promise((resolve) => {
    const encoder = new FileReader();
    encoder.addEventListener("load", () => resolve({ Data: String(encoder.result) }), {
      once: true,
    });
    encoder.addEventListener(
      "error",
      () => resolve({ Refused: "The font could not be decoded." }),
      {
        once: true,
      },
    );
    encoder.readAsDataURL(blob);
  });
}

const SAMPLE = "The quick brown fox jumps over the lazy dog.";

const specimen = (font: string, scheme: "light" | "dark") => {
  const { variables } = pageTheme(scheme);
  return `<!doctype html><html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" />
<style>
@font-face { font-family: preview; src: url("${font}"); }
html { color-scheme: ${scheme}; background: ${variables["--background"]}; color: ${variables["--foreground"]}; }
body { margin: 0; padding: 32px; font-family: preview; overflow-wrap: anywhere; }
h1 { font-size: 40px; font-weight: normal; }
p { line-height: 1.4; font-size: 24px; }
small { font: 12px monospace; display: block; opacity: 0.6; margin-bottom: 8px; }
</style></head><body>
<h1>Font preview</h1>
<p>ABCDEFGHIJKLMNOPQRSTUVWXYZ<br />abcdefghijklmnopqrstuvwxyz<br />0123456789 !?&amp;@#%(){}[]</p>
${[12, 16, 24, 40, 64].map((size) => `<p style="font-size: ${size}px"><small>${size} px</small>${SAMPLE}</p>`).join("\n")}
</body></html>`;
};

export default function FontFile(props: {
  resource: AssetResource;
  name: string;
  revision: number;
}) {
  const environment = useProvider(Environment);
  const scheme = useSelect(colorScheme, environment);
  const { media, latest } = useSignedMedia(
    untrack(() => props.resource),
    () => props.revision,
  );
  const [font, setFont] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  createEffect(latest, (src) => {
    if (src === null) return;
    setError(null);
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      setError("The font took too long to load.");
      controller.abort();
    }, LOAD_TIMEOUT_MS);
    void readFont(src, controller.signal)
      .then(
        (read) => {
          if (controller.signal.aborted) return;
          if ("Data" in read) setFont(read.Data);
          else setError(read.Refused);
        },
        () => {
          if (!controller.signal.aborted) setError("The font is damaged or unsupported.");
        },
      )
      .finally(() => clearTimeout(timeout));
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  });
  return (
    <Switch fallback={<SurfaceLoading />}>
      <Match when={error()}>
        {(message) => (
          <div
            role="alert"
            class="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 text-center"
          >
            <p class="text-sm font-medium">No preview for this file</p>
            <p class="max-w-sm text-xs leading-relaxed text-muted-foreground">
              {message()} Save it to open in another app.
            </p>
          </div>
        )}
      </Match>
      <Match when={font()}>
        {(data) => (
          <iframe
            title={props.name}
            srcdoc={specimen(data(), scheme())}
            sandbox=""
            class="min-h-0 flex-1 border-0"
          />
        )}
      </Match>
      <Match when={media.state.Failed}>
        <SurfaceFailure
          message="The attachment is unavailable."
          onRetry={() => void media.retry()}
        />
      </Match>
    </Switch>
  );
}
