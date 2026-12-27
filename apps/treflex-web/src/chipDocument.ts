import {
  buildTiptapContent,
  type IsKnownModel,
  type SkillMeta,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";
import { fileDisplayName } from "@t3tools/shared/path";
import {
  formatThreadLink,
  parseThreadLinkHref,
  replaceThreadLinks,
  threadLinkCandidates,
  threadLinkLabelText,
} from "@t3tools/shared/threadLinks";

export interface IChipLookup {
  Skill: (name: string) => SkillMeta | null;
  IsKnownModel: IsKnownModel;
  /** Whether a context record is at hand; a reference to any other stays text. */
  HasRecord: (contextId: string) => boolean;
}

export type IComposerChip =
  | { Kind: "file"; Path: string }
  | { Kind: "skill"; Name: string; Label: string; Description: string | null }
  | { Kind: "model"; InstanceId: string; Model: string; Source: string }
  | { Kind: "secret"; Name: string }
  | { Kind: "thread"; Href: string; Label: string }
  | { Kind: "context"; Id: string; Label: string };

export const modelKey = (instanceId: string, model: string) => `${instanceId}\u0000${model}`;

export interface IDocNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string }[];
  content?: IDocNode[];
}

const THREAD_REFERENCE = "t3-context://v1/thread/treflex-link-";
const THREAD_LINK =
  /\[((?:\\[^\n]|[^\\[\]\n<`])+)\]\((?:<(t3-thread:\/\/v2\/[^\s<>]+)>|(t3-thread:\/\/v2\/[^\s<>()]+))\)/g;
const THREAD_PLACEHOLDER = new RegExp(`\\[x\\]\\(${THREAD_REFERENCE}(\\d+)\\)`, "g");
const CHIPS = new Set(["composer-mention", "composer-skill", "composer-model", "composer-secret"]);

interface IChipBlockOptions {
  /** Formats Markdown, and with `blocks` makes its lists, quotes, headings, rules and code blocks. */
  markdown?: boolean;
  blocks?: boolean;
  /** How many characters at the start stay text. */
  literalLength?: number;
}

/**
 * The blocks that show `text` with its files, skills, models, saved keys, thread links and context
 * records as chips. The document reads back as exactly `text`.
 */
export function chipBlocks(
  text: string,
  lookup: IChipLookup,
  { markdown = false, blocks = true, literalLength = 0 }: IChipBlockOptions = {},
): IDocNode[] {
  // Stock's parser makes chips of context references, not of thread links, so each link goes
  // through it as a reference and comes back as itself.
  const links: { Source: string; Href: string; Label: string }[] = [];
  const marked =
    literalLength > 0 || text.includes(THREAD_REFERENCE)
      ? text
      : text.replace(
          THREAD_LINK,
          (source: string, label: string, angled?: string, bare?: string) => {
            const href = angled ?? bare ?? "";
            if (parseThreadLinkHref(href) === null) return source;
            links.push({ Source: source, Href: href, Label: threadLinkLabelText(label) });
            return `[x](${THREAD_REFERENCE}${links.length - 1})`;
          },
        );
  const restored = (held: string) =>
    held.replace(THREAD_PLACEHOLDER, (source, index: string) => links[+index]?.Source ?? source);
  const chipOrText = (node: IDocNode): IDocNode => {
    const marks = node.marks === undefined ? {} : { marks: node.marks };
    const source = String(node.attrs?.source ?? "");
    const index = new RegExp(THREAD_PLACEHOLDER.source).exec(source)?.[1];
    const link = index === undefined ? undefined : links[+index];
    if (link === undefined && lookup.HasRecord(String(node.attrs?.contextId))) return node;
    return link === undefined
      ? { type: "text", text: source, ...marks }
      : {
          type: node.type,
          attrs: { kind: "thread", contextId: link.Href, label: link.Label, source: link.Source },
          ...marks,
        };
  };
  const convert = (node: IDocNode): IDocNode => {
    if (node.type === "text") return { ...node, text: restored(node.text ?? "") };
    if (CHIPS.has(node.type)) return node;
    if (node.type === "composer-context-reference") return chipOrText(node);
    const { attrs, content: held, ...block } = node;
    const content: IDocNode[] = [];
    for (const child of (held ?? []).map(convert)) {
      const last = content.at(-1);
      if (child.type === "text" && last?.type === "text" && sameMarks(child, last))
        last.text = `${last.text}${child.text}`;
      else content.push(child);
    }
    return {
      ...block,
      ...(attrs === undefined ? {} : { attrs: mapStrings(attrs, restored) }),
      ...(content.length > 0 ? { content } : {}),
    };
  };
  const built = buildTiptapContent(marked, lookup.Skill, {
    styling: markdown,
    blocks,
    literalLength,
    isKnownModel: lookup.IsKnownModel,
  }) as unknown as IDocNode[];
  return built.map(convert);
}

const sameMarks = (left: IDocNode, right: IDocNode) =>
  JSON.stringify(left.marks ?? []) === JSON.stringify(right.marks ?? []);

const mapStrings = (attrs: Record<string, unknown>, change: (held: string) => string) =>
  Object.fromEntries(
    Object.entries(attrs).map(([key, held]) => [
      key,
      typeof held === "string" ? change(held) : held,
    ]),
  );

/** `text` on one line, with each file, saved key, thread link and context record as its name. */
export function namedText(text: string): string {
  return chipBlocks(text, {
    Skill: () => null,
    IsKnownModel: () => false,
    HasRecord: () => true,
  })
    .map((paragraph) =>
      (paragraph.content ?? [])
        .map((node) => {
          if (node.type === "composer-mention") return fileDisplayName(String(node.attrs?.path));
          return node.text ?? String(node.attrs?.label ?? node.attrs?.name ?? "");
        })
        .join(""),
    )
    .join(" ")
    .trim();
}

// Follows threadLinkContextReferences in packages/shared/src/composerContextReferences.ts, but a
// link stays a link.
/** Names each thread link that has no label, or is a web address, so that it becomes a chip. */
export function labelThreadLinks(
  text: string,
  title: (threadId: string, environmentId: string) => string | undefined,
): string {
  return replaceThreadLinks(text, (link, label) => {
    if (link.environmentId === null) return undefined;
    const named = label === undefined ? "" : threadLinkLabelText(label).trim();
    if (named !== "" && link.hosted !== true) return undefined;
    const candidates = threadLinkCandidates(link, link.environmentId);
    const ref =
      candidates.find((held) => title(held.threadId, held.environmentId) !== undefined) ??
      candidates[0]!;
    return formatThreadLink(
      ref,
      named || title(ref.threadId, ref.environmentId)?.trim() || "Thread",
    );
  });
}
