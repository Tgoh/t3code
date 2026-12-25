import { toastManager } from "../ui/toastStore";

const CHECK_EVERY_MS = 10 * 60 * 1_000;
const DISMISSED = "treflex:dismissed-build";

/** A build is named by the hashed entry script its `index.html` loads. */
export function entryScript(html: string): string | null {
  for (const [tag] of html.matchAll(/<script\b[^>]*>/g)) {
    if (!/\btype="module"/.test(tag)) continue;
    const src = /\bsrc="([^"]+)"/.exec(tag)?.[1];
    if (src !== undefined) return src;
  }
  return null;
}

export function runningBuild(): string | null {
  const src = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
  return src === undefined ? null : new URL(src).pathname;
}

function dismissedBuild(): string | null {
  try {
    return localStorage.getItem(DISMISSED);
  } catch {
    return null;
  }
}

async function servedBuild(): Promise<string | null> {
  try {
    // Not a navigation, so the service worker passes it to the network.
    const response = await fetch("/", { cache: "no-store" });
    return response.ok ? entryScript(await response.text()) : null;
  } catch {
    return null;
  }
}

/**
 * Prompts while the server serves a build other than the page's own: a tab left open across a
 * rebuild, or a load the service worker answered from its cache. `prompt` returns its close.
 */
export function watchForNewBuild(prompt: (dismiss: () => void) => () => void = newBuildToast) {
  const running = runningBuild();
  if (running === null) return;
  let checking = false;
  let open: { build: string; close: () => void } | null = null;
  const check = async () => {
    if (checking || document.visibilityState !== "visible") return;
    checking = true;
    const served = await servedBuild();
    checking = false;
    if (served === null) return;
    const wanted = served !== running && served !== dismissedBuild();
    if (!wanted) {
      open?.close();
      open = null;
    } else if (open === null) {
      open = {
        build: served,
        close: prompt(() => {
          try {
            localStorage.setItem(DISMISSED, served);
          } catch {}
          open = null;
        }),
      };
    }
  };
  void check();
  setInterval(() => void check(), CHECK_EVERY_MS);
  // A suspended phone app runs no timers, so coming back checks at once.
  document.addEventListener("visibilitychange", () => void check());
  addEventListener("pageshow", (event) => {
    if (event.persisted) void check();
  });
}

function newBuildToast(dismiss: () => void) {
  let closing = false;
  const id = toastManager.add({
    type: "info",
    title: "New version available",
    description: "Reload to use it. Drafts are kept.",
    timeout: 0,
    priority: "high",
    actionProps: { children: "Reload", onClick: () => location.reload() },
    data: { hideCopyButton: true },
    onClose: () => {
      if (!closing) dismiss();
    },
  });
  return () => {
    closing = true;
    toastManager.close(id);
  };
}
