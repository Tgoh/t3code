import { GITHUB_ALERT_MARKER } from "@t3tools/shared/markdownGithubAlerts";
import type { Token, Tokens } from "marked";

/** A quote shown as a titled note, such as `> [!WARNING]` or `★ Insight ───`, without its marker. */
export interface IAlertQuote extends Tokens.Blockquote {
  Alert?: string;
}

/** The note's title, such as "Warning". */
export const alertLabel = (kind: string): string =>
  `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;

// Follows readGithubAlert in packages/shared/src/markdownGithubAlerts.ts, for marked's tokens.
function alertQuote(quote: IAlertQuote): IAlertQuote {
  if (quote.Alert !== undefined) return quote;
  const [paragraph, ...blocks] = quote.tokens;
  if (paragraph?.type !== "paragraph") return quote;
  const [first, ...inline] = (paragraph as Tokens.Paragraph).tokens;
  if (first?.type !== "text") return quote;
  const words = (first as Tokens.Text).text;
  const match = GITHUB_ALERT_MARKER.exec(words);
  if (match === null) return quote;
  const left = words.slice(match[0].length);
  const breaks = inline[0]?.type === "br";
  if (left === "" && inline.length > 0 && !breaks && !match[0].endsWith("\n")) return quote;
  const kept =
    left === "" ? inline.slice(breaks ? 1 : 0) : [{ ...first, raw: left, text: left }, ...inline];
  return {
    ...quote,
    Alert: match[1]!.toLowerCase(),
    tokens: kept.length === 0 ? blocks : [{ ...paragraph, tokens: kept }, ...blocks],
  };
}

/** These blocks with every note among them read, in lists and other quotes too. */
export function alertTokens(tokens: readonly Token[]): Token[] {
  return tokens.map((token): Token => {
    if (token.type === "blockquote") {
      const quote = alertQuote(token as Tokens.Blockquote);
      return { ...quote, tokens: alertTokens(quote.tokens) };
    }
    if (token.type === "list" || token.type === "footnotes") {
      const items = (token as unknown as { items: Tokens.ListItem[] }).items.map((item) => ({
        ...item,
        tokens: alertTokens(item.tokens),
      }));
      return { ...token, items } as Token;
    }
    return token;
  });
}
