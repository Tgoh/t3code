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
}

export type IComposerChip =
  | { Kind: "file"; Path: string }
  | { Kind: "skill"; Name: string; Label: string; Description: string | null }
  | { Kind: "model"; InstanceId: string; Model: string; Source: string }
  | { Kind: "thread"; Href: string; Label: string };

export const modelKey = (instanceId: string, model: string) => `${instanceId}\u0000${model}`;

export interface IDocNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: IDocNode[];
}

const THREAD_REFERENCE = "t3-context://v1/thread/treflex-link-";
const THREAD_LINK =
  /\[((?:\\[^\n]|[^\\[\]\n<`])+)\]\((?:<(t3-thread:\/\/v2\/[^\s<>]+)>|(t3-thread:\/\/v2\/[^\s<>()]+))\)/g;
const THREAD_PLACEHOLDER = new RegExp(`\\[x\\]\\(${THREAD_REFERENCE}(\\d+)\\)`, "g");
const CHIPS = new Set(["composer-mention", "composer-skill", "composer-model"]);

/**
 * The paragraphs that show `text` with its files, skills, models and thread links as chips. The
 * document reads back as exactly `text`. The first `literalLength` characters stay text.
 */
export function chipParagraphs(text: string, lookup: IChipLookup, literalLength = 0): IDocNode[] {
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
  const inline = (node: IDocNode): IDocNode => {
    if (node.type === "text") return { ...node, text: restored(node.text ?? "") };
    if (CHIPS.has(node.type)) return node;
    const source = String(node.attrs?.source ?? "");
    const index = new RegExp(THREAD_PLACEHOLDER.source).exec(source)?.[1];
    const link = index === undefined ? undefined : links[+index];
    return link === undefined
      ? { type: "text", text: source }
      : {
          type: node.type,
          attrs: { kind: "thread", contextId: link.Href, label: link.Label, source: link.Source },
        };
  };
  const paragraphs = buildTiptapContent(marked, lookup.Skill, {
    styling: false,
    literalLength,
    isKnownModel: lookup.IsKnownModel,
  }) as unknown as IDocNode[];
  return paragraphs.map((paragraph) => {
    const content: IDocNode[] = [];
    for (const node of (paragraph.content ?? []).map(inline)) {
      const last = content.at(-1);
      if (node.type === "text" && last?.type === "text") last.text = `${last.text}${node.text}`;
      else content.push(node);
    }
    return { type: "paragraph", ...(content.length > 0 ? { content } : {}) };
  });
}

/** `text` on one line, with each file and thread link as its name. */
export function namedText(text: string): string {
  return chipParagraphs(text, { Skill: () => null, IsKnownModel: () => false })
    .map((paragraph) =>
      (paragraph.content ?? [])
        .map((node) => {
          if (node.type === "composer-mention") return fileDisplayName(String(node.attrs?.path));
          return node.text ?? String(node.attrs?.label ?? "");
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
