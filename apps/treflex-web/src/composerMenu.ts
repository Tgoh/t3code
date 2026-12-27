import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import {
  dedupeProviderSkillsByName,
  dedupeSlashMenuItems,
  getProviderSkillsForSlashMenu,
  getProviderSlashCommandsForSlashMenu,
  isProviderSkillUserInvocable,
  providerSkillSearchText,
  type ProviderSkillSourceKind,
  resolveProviderSkillSourceKind,
} from "@t3tools/client-runtime/providerSkills";
import type {
  ServerProvider,
  ServerProviderSkill,
  ServerProviderSlashCommand,
} from "@t3tools/contracts";
import {
  type ComposerTrigger,
  detectComposerTrigger,
  replaceTextRange,
  serializeComposerFileLink,
} from "@t3tools/shared/composerTrigger";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { foldSearchText } from "@t3tools/shared/path";
import {
  insertRankedSearchResult,
  normalizeSearchQuery,
  scoreQueryMatch,
} from "@t3tools/shared/searchRanking";
import { type ActionGenerator, attempt, type Entity, action } from "treflex";

import { searchEntriesEffect } from "./Infrastructure/commandEffects";
import { delay } from "./Infrastructure/delay";
import { ServerError } from "./Infrastructure/serverError";

export type IMenuTrigger = ComposerTrigger & { kind: "path" | "slash-command" | "skill" };

export type IBuiltInCommand = "model" | "secret" | "side" | "btw" | "fork" | "clear";

export interface IMenuItem {
  Id: string;
  Kind: "file" | "directory" | "thread" | "model" | "command" | "skill";
  Label: string;
  Description: string;
  Insert: string;
  /** A file's path, which picks its icon. */
  Path?: string;
  /** A model's provider, which picks its icon. */
  Driver?: string;
  /** A command this client runs, where the provider's own only insert their text. */
  BuiltIn?: IBuiltInCommand;
  /** Listed to say why it can't run yet; picking it does nothing. */
  Blocked?: true;
  /** Where a skill comes from. */
  Source?: ProviderSkillSourceKind;
}

/** The built-in commands the thread offers besides `/model`. */
export interface ISlashOffers {
  /** Null where the thread offers no side chats; `Blocked` says why one can't start yet. */
  SideChat: { Blocked: string | null } | null;
  Secret: boolean;
  Fork: boolean;
  Clear: boolean;
  /** Whether the provider's own `/compact` is listed. */
  Compact: boolean;
}

const NO_OFFERS: ISlashOffers = {
  SideChat: null,
  Secret: false,
  Fork: false,
  Clear: false,
  Compact: false,
};

export interface IProjectEntry {
  path: string;
  kind: "file" | "directory";
}

export const MENU_PLACEHOLDER = "Ask anything. @ files, $ skills, / commands";

export const FILE_SEARCH_LIMIT = 80;
const FILE_SEARCH_DEBOUNCE_MS = 120;

export interface IFileSearch extends Entity<IFileSearch> {
  /** What the shown entries were found for, null before the first search settles. */
  Query: string | null;
  Root: string | null;
  Entries: IProjectEntry[];
}

/** Each keystroke replaces the search waiting before it, so only a settled query is sent. */
export const searchFiles = action(
  function* searchFiles(
    draft: IFileSearch,
    environmentId: string,
    root: string | null,
    query: string,
  ): ActionGenerator {
    if (query === draft.Query && root === draft.Root) return;
    yield* delay(FILE_SEARCH_DEBOUNCE_MS);
    let entries: IProjectEntry[] = [];
    if (root !== null) {
      const [failure, found] = yield* attempt(
        searchEntriesEffect({
          EnvironmentId: environmentId,
          Cwd: root,
          Query: query,
          Limit: FILE_SEARCH_LIMIT,
        }),
        ServerError,
      );
      if (!failure) entries = found.Entries;
    }
    draft.Query = query;
    draft.Root = root;
    draft.Entries = entries;
  },
  { whileRunning: "restart" },
);

/** The menu the caret is in, if any. The client has no pull request menu, so `#` opens none. */
export function menuTrigger(text: string, cursor: number): IMenuTrigger | null {
  const trigger = detectComposerTrigger(text, cursor);
  return trigger === null || trigger.kind === "pull-request" ? null : (trigger as IMenuTrigger);
}

const basename = (path: string) =>
  path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
const dirname = (path: string) =>
  path.slice(0, Math.max(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"))));

// Follows the path items in apps/web/src/components/chat/useComposerMenuItems.ts.
export function fileItems(entries: ReadonlyArray<IProjectEntry>): IMenuItem[] {
  return entries.map((entry) => ({
    Id: `path:${entry.kind}:${entry.path}`,
    Kind: entry.kind,
    Label: basename(entry.path).normalize("NFC"),
    Description: dirname(entry.path).normalize("NFC"),
    Insert: `${serializeComposerFileLink(entry.path)} `,
    ...(entry.kind === "file" ? { Path: entry.path } : {}),
  }));
}

// Follows scoreProviderSkill in apps/web/src/providerSkillSearch.ts.
function scoreSkill(skill: ServerProviderSkill, rawQuery: string): number | null {
  const query = providerSkillSearchText(rawQuery);
  const scores = [
    scoreQueryMatch({
      value: providerSkillSearchText(skill.name),
      query,
      exactBase: 0,
      prefixBase: 2,
      boundaryBase: 4,
      includesBase: 6,
      fuzzyBase: 100,
      boundaryMarkers: ["-", "_", "/"],
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(formatProviderSkillDisplayName(skill)),
      query,
      exactBase: 1,
      prefixBase: 3,
      boundaryBase: 5,
      includesBase: 7,
      fuzzyBase: 110,
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(skill.shortDescription),
      query,
      exactBase: 20,
      prefixBase: 22,
      boundaryBase: 24,
      includesBase: 26,
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(skill.description),
      query,
      exactBase: 30,
      prefixBase: 32,
      boundaryBase: 34,
      includesBase: 36,
    }),
    scoreQueryMatch({
      value: providerSkillSearchText(skill.scope),
      query,
      exactBase: 40,
      prefixBase: 42,
      includesBase: 44,
    }),
  ].filter((score) => score !== null);
  return scores.length === 0 ? null : Math.min(...scores);
}

const skillDescription = (skill: ServerProviderSkill) =>
  skill.shortDescription ?? skill.description ?? (skill.scope ? `${skill.scope} skill` : "");

const skillItem = (skill: ServerProviderSkill, label: string): IMenuItem => ({
  Id: `skill:${skill.name}`,
  Kind: "skill",
  Label: label,
  Description: skillDescription(skill),
  Insert: `$${skill.name} `,
  Source: resolveProviderSkillSourceKind(skill),
});

// Follows searchProviderSkills in apps/web/src/providerSkillSearch.ts.
export function skillItems(skills: ReadonlyArray<ServerProviderSkill>, query: string): IMenuItem[] {
  const enabled = dedupeProviderSkillsByName(skills.filter(isProviderSkillUserInvocable));
  const normalized = normalizeSearchQuery(query, { trimLeadingPattern: /^\p{Sc}+/u });
  const ranked: Array<{ item: ServerProviderSkill; score: number; tieBreaker: string }> = [];
  for (const skill of enabled) {
    const score = normalized ? scoreSkill(skill, normalized) : 0;
    if (score === null) continue;
    insertRankedSearchResult(
      ranked,
      {
        item: skill,
        score,
        tieBreaker: `${formatProviderSkillDisplayName(skill).toLowerCase()}\u0000${skill.name}`,
      },
      Number.POSITIVE_INFINITY,
    );
  }
  return (normalized ? ranked.map((entry) => entry.item) : enabled).map((skill) =>
    skillItem(skill, formatProviderSkillDisplayName(skill)),
  );
}

/** Ahead of a skill's name in the `/` menu, which dims it. */
export const SKILL_PREFIX = "/skill:";

function builtInCommands(
  offers: ISlashOffers,
): Array<{ Name: IBuiltInCommand; Description: string }> {
  const { SideChat, Secret, Fork, Clear } = offers;
  return [
    { Name: "model", Description: "Switch response model for this thread" },
    ...(Secret
      ? [{ Name: "secret" as const, Description: "Add a key or password, kept out of chat" }]
      : []),
    ...(SideChat === null
      ? []
      : [
          {
            Name: "side" as const,
            Description: SideChat.Blocked ?? "Ask a side question in a new side chat",
          },
          { Name: "btw" as const, Description: SideChat.Blocked ?? "Same as /side" },
        ]),
    ...(Fork ? [{ Name: "fork" as const, Description: "Fork from the last response" }] : []),
    ...(Clear
      ? [
          {
            Name: "clear" as const,
            Description: "Start a fresh session; earlier messages stay visible",
          },
        ]
      : []),
  ];
}

type ISlashEntry =
  | { Kind: "builtIn"; Name: IBuiltInCommand; Description: string }
  | { Kind: "command"; Command: ServerProviderSlashCommand }
  | { Kind: "skill"; Skill: ServerProviderSkill };

const commandDescription = (command: ServerProviderSlashCommand) =>
  command.description ?? command.input?.hint ?? "Run provider command";

function scoreSlash(entry: ISlashEntry, query: string): number | null {
  if (entry.Kind === "skill") {
    if (query === "skill") return 0;
    const skillQuery = query.startsWith("skill:") ? query.slice("skill:".length) : query;
    const score = skillQuery ? scoreSkill(entry.Skill, skillQuery) : 0;
    if (score !== null) return score;
    return "skill".startsWith(query) ? Number.MAX_SAFE_INTEGER : null;
  }
  const name = entry.Kind === "builtIn" ? entry.Name : entry.Command.name;
  const folded = foldSearchText(query);
  const scores = [
    scoreQueryMatch({
      value: foldSearchText(name),
      query: folded,
      // "/résumé" typed in full must rank above "/resume".
      exactBase: name.normalize("NFC").toLowerCase() === query.normalize("NFC") ? 0 : 1,
      prefixBase: 2,
      boundaryBase: 4,
      includesBase: 6,
      fuzzyBase: 100,
      boundaryMarkers: ["-", "_", "/"],
    }),
    scoreQueryMatch({
      value: foldSearchText(
        entry.Kind === "builtIn" ? entry.Description : commandDescription(entry.Command),
      ),
      query: folded,
      exactBase: 20,
      prefixBase: 22,
      boundaryBase: 24,
      includesBase: 26,
    }),
  ].filter((score) => score !== null);
  return scores.length === 0 ? null : Math.min(...scores);
}

/**
 * Follows the slash items in apps/web/src/components/chat/useComposerMenuItems.ts and
 * searchSlashCommandItems in composerSlashCommandSearch.ts. Commands work only at the start of the
 * message; skills, `/model` and `/secret` work anywhere.
 */
export function slashItems(
  commands: ReadonlyArray<ServerProviderSlashCommand>,
  skills: ReadonlyArray<ServerProviderSkill>,
  driver: string | null,
  query: string,
  atPromptStart: boolean,
  showSkills = true,
  offers: ISlashOffers = NO_OFFERS,
): IMenuItem[] {
  const menuSkills = getProviderSkillsForSlashMenu(skills, showSkills);
  const entries: ISlashEntry[] = [
    ...builtInCommands(offers)
      .filter(({ Name }) => atPromptStart || Name === "model" || Name === "secret")
      .map((command): ISlashEntry => ({ Kind: "builtIn", ...command })),
    ...(atPromptStart
      ? getProviderSlashCommandsForSlashMenu(
          commands,
          skills,
          driver as ServerProvider["driver"],
          showSkills,
        )
          // The provider's own would fork or clear a session this client still treats as live.
          .filter(
            ({ name }) =>
              name !== "fork" &&
              (name !== "clear" || !offers.Clear) &&
              (name !== "compact" || offers.Compact),
          )
          .map((command): ISlashEntry => ({ Kind: "command", Command: command }))
      : []),
    ...menuSkills.map((skill): ISlashEntry => ({ Kind: "skill", Skill: skill })),
  ];
  const normalized = normalizeSearchQuery(query, { trimLeadingPattern: /^\/+/ });
  let matched = entries;
  if (normalized) {
    const ranked: Array<{ item: ISlashEntry; score: number; tieBreaker: string }> = [];
    for (const entry of entries) {
      const score = scoreSlash(entry, normalized);
      if (score === null) continue;
      insertRankedSearchResult(
        ranked,
        {
          item: entry,
          score,
          tieBreaker:
            entry.Kind === "builtIn"
              ? `0\u0000${entry.Name}`
              : entry.Kind === "command"
                ? `1\u0000${entry.Command.name}`
                : `2\u0000${entry.Skill.name}`,
        },
        Number.POSITIVE_INFINITY,
      );
    }
    matched = ranked.map((entry) => entry.item);
  }
  return dedupeSlashMenuItems(
    matched.map((entry) =>
      entry.Kind === "command"
        ? { type: "provider-slash-command", command: entry.Command, entry }
        : entry.Kind === "skill"
          ? { type: "skill", skill: entry.Skill, entry }
          : { type: "slash-command", entry },
    ),
  ).map(({ entry }): IMenuItem => {
    if (entry.Kind === "skill")
      return skillItem(entry.Skill, SKILL_PREFIX + formatProviderSkillDisplayName(entry.Skill));
    if (entry.Kind === "command")
      return {
        Id: `command:${entry.Command.name}`,
        Kind: "command",
        Label: `/${entry.Command.name}`,
        Description: commandDescription(entry.Command),
        Insert: `/${entry.Command.name} `,
      };
    const takesPrompt = entry.Name === "side" || entry.Name === "btw";
    return {
      Id: `builtin:${entry.Name}`,
      Kind: "command",
      Label: `/${entry.Name}`,
      Description: entry.Description,
      Insert: takesPrompt ? `/${entry.Name} ` : "",
      BuiltIn: entry.Name,
      ...(takesPrompt && offers.SideChat?.Blocked != null ? { Blocked: true as const } : {}),
    };
  });
}

/** Replaces the trigger's token with the pick, swallowing one space already after it. */
export function applyMenuItem(
  text: string,
  trigger: IMenuTrigger,
  insert: string,
): { Text: string; Cursor: number } {
  const end =
    insert.endsWith(" ") && text[trigger.rangeEnd] === " "
      ? trigger.rangeEnd + 1
      : trigger.rangeEnd;
  const { text: next, cursor } = replaceTextRange(text, trigger.rangeStart, end, insert);
  return { Text: next, Cursor: cursor };
}

/** Puts a reference in the text with the space around it that keeps it apart from other words. */
export function insertReference(
  text: string,
  at: number,
  reference: string,
): { Text: string; Cursor: number } {
  const insert = `${leadingBoundary(text, at)}${reference} `;
  const end = text[at] === " " ? at + 1 : at;
  const { text: next, cursor } = replaceTextRange(text, at, end, insert);
  return { Text: next, Cursor: cursor };
}

export const MENU_EMPTY: Record<IMenuTrigger["kind"], string> = {
  path: "No matching files or folders.",
  "slash-command": "No matching command.",
  skill: "No skills found. Try / to browse provider commands.",
};
