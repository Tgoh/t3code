import type { UsageProviderKind } from "@t3tools/contracts";

// Follows PROVIDER_PRESENTATION in apps/web/src/components/usage/usageProviders.ts.
export const PROVIDERS: Record<
  UsageProviderKind,
  { Label: string; Color: string; Driver: string }
> = {
  codex: { Label: "Codex", Color: "var(--foreground)", Driver: "codex" },
  claude: { Label: "Claude Code", Color: "#d97757", Driver: "claudeAgent" },
  grok: {
    Label: "Grok Build",
    Color: "color-mix(in oklab, var(--foreground) 72%, var(--background))",
    Driver: "grok",
  },
  cursor: { Label: "Cursor", Color: "#8b8b8b", Driver: "cursor" },
  opencode: { Label: "OpenCode", Color: "#5b9bbd", Driver: "opencode" },
  antigravity: { Label: "Antigravity", Color: "#8c7bd1", Driver: "antigravity" },
  pi: { Label: "Pi", Color: "#4d9f8a", Driver: "pi" },
  muse: { Label: "Muse Code", Color: "#0866ff", Driver: "muse" },
};

export const PROVIDER_ORDER = Object.keys(PROVIDERS) as UsageProviderKind[];

export const LIMIT_DRIVER_LABELS: Record<string, string> = Object.fromEntries(
  Object.values(PROVIDERS).map((entry) => [entry.Driver, entry.Label]),
);

export const metricField = (metric: "cost" | "tokens"): "costUsd" | "totalTokens" =>
  metric === "cost" ? "costUsd" : "totalTokens";

/** The class of figures that can still change while their provider is read. */
export const figureClass = (loading: boolean) =>
  loading ? "transition-opacity opacity-40 delay-150" : "transition-opacity";
