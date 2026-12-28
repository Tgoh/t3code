import type { KeybindingWhenNode } from "@t3tools/contracts";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  parseKeybindingWhenExpression,
} from "@t3tools/shared/keybindings";

// Follows apps/web/src/components/settings/KeybindingsSettings.logic.ts, and the node helpers of
// WhenExpressionNodeEditor in KeybindingsSettings.tsx.

export type IWhen = KeybindingWhenNode | undefined;
export type IWhenOperator = "and" | "or";

export function whenText(node: IWhen): string {
  if (!node) return "";
  const wrap = (inner: KeybindingWhenNode) =>
    inner.type === "identifier" || inner.type === "not" ? whenText(inner) : `(${whenText(inner)})`;
  switch (node.type) {
    case "identifier":
      return node.name;
    case "not":
      return `!${wrap(node.node)}`;
    case "and":
      return `${wrap(node.left)} && ${wrap(node.right)}`;
    case "or":
      return `${wrap(node.left)} || ${wrap(node.right)}`;
  }
}

function addIdentifiers(node: IWhen, identifiers: Set<string>): void {
  if (!node) return;
  if (node.type === "identifier") identifiers.add(node.name);
  else if (node.type === "not") addIdentifiers(node.node, identifiers);
  else {
    addIdentifiers(node.left, identifiers);
    addIdentifiers(node.right, identifiers);
  }
}

const CORE_VARIABLES = [
  "terminalFocus",
  "terminalOpen",
  "previewOpen",
  "composerEmpty",
  "isWeb",
  "isDesktop",
  "true",
  "false",
];

const KNOWN_VARIABLES = new Set(CORE_VARIABLES);
for (const binding of DEFAULT_RESOLVED_KEYBINDINGS)
  addIdentifiers(binding.whenAst, KNOWN_VARIABLES);

export const WHEN_VARIABLES: readonly string[] = [
  ...CORE_VARIABLES,
  ...[...KNOWN_VARIABLES]
    .filter((name) => !CORE_VARIABLES.includes(name))
    .toSorted((left, right) => left.localeCompare(right)),
];

export const isKnownVariable = (name: string) => KNOWN_VARIABLES.has(name);

export function unknownVariables(node: IWhen): string[] {
  const identifiers = new Set<string>();
  addIdentifiers(node, identifiers);
  return [...identifiers].filter((name) => !KNOWN_VARIABLES.has(name)).toSorted();
}

/** The condition typed as text, where no text is always, or null for one that doesn't parse. */
export function parseWhen(text: string): { When: IWhen } | null {
  const trimmed = text.trim();
  if (trimmed === "") return { When: undefined };
  const When = parseKeybindingWhenExpression(trimmed);
  return When ? { When } : null;
}

export const newCondition = (): KeybindingWhenNode => ({
  type: "identifier",
  name: CORE_VARIABLES[0]!,
});

export const newGroup = (operator: IWhenOperator): KeybindingWhenNode => ({
  type: operator,
  left: newCondition(),
  right: { type: "not", node: newCondition() },
});

export const withAlso = (value: IWhen, added: KeybindingWhenNode): KeybindingWhenNode =>
  value ? { type: "and", left: value, right: added } : added;

/** One variable, or its opposite; null for a group. */
export function conditionOf(node: KeybindingWhenNode): { Name: string; Negated: boolean } | null {
  if (node.type === "identifier") return { Name: node.name, Negated: false };
  return node.type === "not" && node.node.type === "identifier"
    ? { Name: node.node.name, Negated: true }
    : null;
}

export function conditionNode(name: string, negated: boolean): KeybindingWhenNode {
  const node: KeybindingWhenNode = { type: "identifier", name };
  return negated ? { type: "not", node } : node;
}

export function childrenOf(
  node: KeybindingWhenNode,
  operator: IWhenOperator,
): KeybindingWhenNode[] {
  return node.type === operator
    ? [...childrenOf(node.left, operator), ...childrenOf(node.right, operator)]
    : [node];
}

/** The children joined left to right; none leaves one new condition. */
export function joined(
  children: readonly KeybindingWhenNode[],
  operator: IWhenOperator,
): KeybindingWhenNode {
  const [first = newCondition(), ...rest] = children;
  return rest.reduce<KeybindingWhenNode>((left, right) => ({ type: operator, left, right }), first);
}

export function removeLabel(node: KeybindingWhenNode, depth: number): string {
  if (depth === 0) return "Clear all conditions";
  return conditionOf(node) === null ? "Remove group and its conditions" : "Remove condition";
}
