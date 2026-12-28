import { GITHUB_ALERT_MARKER } from "@t3tools/shared/markdownGithubAlerts";
import type { Tokens } from "marked";

/** A quote that a host shows as a note, such as `> [!WARNING]`, without its marker. */
export interface IAlertQuote extends Tokens.Blockquote {
  Alert?: string;
}

/** The note's title, such as "Warning". */
export const alertLabel = (kind: string): string =>
  `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;

// Follows readGithubAlert in packages/shared/src/markdownGithubAlerts.ts, for marked's tokens.
export function alertQuote(quote: Tokens.Blockquote): IAlertQuote {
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
