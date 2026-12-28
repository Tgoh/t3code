// Follows apps/web/src/projectIconOptions.ts, the draft in
// apps/web/src/components/settings/ProjectIconPickerDialog.tsx, and defaultProjectIcon in
// ProjectSettingsPanel.logic.ts beside it.
import {
  type ProjectIconColor,
  type ProjectIconOverride,
  ProjectMonogramText,
} from "@t3tools/contracts";
import { countProjectMonogramGraphemes } from "@t3tools/shared/projectMonogram";
import * as Schema from "effect/Schema";

import type { IWireProject } from "./Infrastructure/wire";
import { projectColor, projectMonogram } from "./projectIcon";

export const ICON_CATEGORIES: ReadonlyArray<{ Label: string; Icons: readonly string[] }> = [
  {
    Label: "Work",
    Icons: [
      "briefcase",
      "kanban",
      "list-todo",
      "clipboard-list",
      "calendar",
      "target",
      "flag",
      "trophy",
      "presentation",
      "chart-line",
      "chart-pie",
      "users",
      "message-square",
      "mail",
      "inbox",
      "megaphone",
      "handshake",
    ],
  },
  {
    Label: "Code",
    Icons: [
      "folder-code",
      "code-2",
      "terminal",
      "braces",
      "bug",
      "git-branch",
      "git-pull-request",
      "git-merge",
      "git-commit-horizontal",
      "server",
      "database",
      "cpu",
      "bot",
      "sparkles",
      "workflow",
      "blocks",
      "puzzle",
      "cloud-cog",
    ],
  },
  {
    Label: "Files",
    Icons: [
      "folder",
      "folder-open",
      "folder-git-2",
      "file",
      "file-text",
      "file-code",
      "files",
      "archive",
      "book-open",
      "notebook-pen",
      "bookmark",
      "image",
      "paperclip",
      "package",
    ],
  },
  {
    Label: "Status",
    Icons: [
      "circle-check",
      "circle-alert",
      "circle-dot",
      "clock",
      "hourglass",
      "timer",
      "eye",
      "shield-check",
      "lock",
      "flame",
      "zap",
      "star",
      "heart",
      "pin",
      "bell",
    ],
  },
  {
    Label: "Objects",
    Icons: [
      "rocket",
      "wrench",
      "cog",
      "lightbulb",
      "flask-conical",
      "key",
      "palette",
      "pen-tool",
      "camera",
      "music",
      "gamepad-2",
      "gift",
      "coffee",
      "shopping-bag",
      "brain",
    ],
  },
  {
    Label: "Places",
    Icons: [
      "globe-2",
      "cloud",
      "smartphone",
      "monitor",
      "layers-3",
      "house",
      "map",
      "compass",
      "plane",
      "leaf",
      "sun",
      "moon",
    ],
  },
];

export const CATEGORY_ICONS = ICON_CATEGORIES.flatMap((category) => category.Icons);

export const EMOJI_CATEGORIES: ReadonlyArray<{
  Label: string;
  Emojis: ReadonlyArray<readonly [emoji: string, label: string]>;
}> = [
  {
    Label: "Work and tech",
    Emojis: [
      ["💻", "Computer"],
      ["🖥️", "Desktop"],
      ["⌨️", "Keyboard"],
      ["📱", "Mobile"],
      ["🌐", "Web"],
      ["🤖", "Robot"],
      ["🧠", "Brain"],
      ["⚙️", "Gear"],
      ["🛠️", "Tools"],
      ["🧪", "Test tube"],
      ["🗄️", "Database"],
      ["☁️", "Cloud"],
      ["📦", "Package"],
      ["🔒", "Lock"],
    ],
  },
  {
    Label: "Ideas and status",
    Emojis: [
      ["🚀", "Rocket"],
      ["✨", "Sparkles"],
      ["⚡", "Lightning"],
      ["🔥", "Fire"],
      ["💡", "Idea"],
      ["🧩", "Puzzle"],
      ["📊", "Chart"],
      ["📚", "Books"],
    ],
  },
  {
    Label: "Fun and life",
    Emojis: [
      ["🎮", "Game"],
      ["🎵", "Music"],
      ["🎬", "Movie"],
      ["🖼️", "Picture"],
      ["🛍️", "Shopping"],
      ["🦄", "Unicorn"],
      ["🐙", "Octopus"],
      ["🌱", "Seedling"],
    ],
  },
];

const LISTED_EMOJI = new Set(
  EMOJI_CATEGORIES.flatMap((category) => category.Emojis.map(([emoji]) => emoji)),
);

export const isListedEmoji = (emoji: string): boolean => LISTED_EMOJI.has(emoji);

const isMonogramText = Schema.is(ProjectMonogramText);
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The letters as they're saved, or null when they aren't one or two letters or numbers. */
export function monogramText(letters: string): string | null {
  const text = letters.normalize("NFKC").trim().toUpperCase();
  return isMonogramText(text) && countProjectMonogramGraphemes(text, graphemes) <= 2 ? text : null;
}

/** The emoji that `value` starts with. */
export function firstEmoji(value: string): string | null {
  const segment = graphemes.segment(value.trim())[Symbol.iterator]().next().value?.segment;
  if (segment === undefined) return null;
  const emoji =
    /\p{Extended_Pictographic}/u.test(segment) ||
    /^\p{Regional_Indicator}{2}$/u.test(segment) ||
    /^[#*0-9]\uFE0F?\u20E3$/u.test(segment);
  return emoji ? segment : null;
}

export interface IIconDraft {
  Mode: ProjectIconOverride["kind"];
  IconName: string;
  Color: ProjectIconColor;
  Letters: string;
  Emoji: string;
}

export function iconDraft(
  current: ProjectIconOverride | null | undefined,
  title: string,
): IIconDraft {
  return {
    Mode: current?.kind ?? "lucide",
    IconName: current?.kind === "lucide" ? current.name : "folder-code",
    Color: current && current.kind !== "emoji" ? current.color : projectColor(title),
    Letters: current?.kind === "monogram" ? current.text : projectMonogram(title),
    Emoji: current?.kind === "emoji" ? current.emoji : "💻",
  };
}

/** Null while the letters or the emoji can't be saved. */
export function iconFromDraft(draft: IIconDraft): ProjectIconOverride | null {
  if (draft.Mode === "lucide") return { kind: "lucide", name: draft.IconName, color: draft.Color };
  if (draft.Mode === "emoji") {
    const emoji = firstEmoji(draft.Emoji);
    return emoji === null ? null : { kind: "emoji", emoji };
  }
  const text = monogramText(draft.Letters);
  return text === null ? null : { kind: "monogram", text, color: draft.Color };
}

type IIconOf = Pick<IWireProject, "faviconPath" | "projectIcon">;

const SCRATCH_ICON = { kind: "lucide", name: "message-square-dashed", color: "gray" } as const;

export const defaultProjectIcon = (scratch: boolean): ProjectIconOverride | null =>
  scratch ? SCRATCH_ICON : null;

export function hasDefaultIcon(project: IIconOf, scratch: boolean): boolean {
  if (project.faviconPath != null) return false;
  const icon = project.projectIcon ?? null;
  if (!scratch) return icon === null;
  return (
    icon?.kind === "lucide" && icon.name === SCRATCH_ICON.name && icon.color === SCRATCH_ICON.color
  );
}

export function iconDescription(project: IIconOf): string {
  const icon = project.projectIcon;
  if (icon == null) return project.faviconPath ?? "Automatic";
  if (icon.kind === "emoji") return icon.emoji;
  return `${icon.kind === "lucide" ? icon.name : icon.text} · ${icon.color}`;
}
