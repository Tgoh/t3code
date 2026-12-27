import type { Token } from "marked";

let decoder: HTMLTextAreaElement | undefined;

// Marked leaves entities in text for its HTML output, and a text node would show them literally.
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  decoder ??= document.createElement("textarea");
  decoder.innerHTML = text;
  return decoder.value;
}

export const plainText = (tokens: Token[] | undefined): string =>
  (tokens ?? [])
    .map((token) =>
      "tokens" in token && token.tokens
        ? plainText(token.tokens)
        : "text" in token
          ? token.text
          : "",
    )
    .join("");
