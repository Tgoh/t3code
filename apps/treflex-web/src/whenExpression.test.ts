import { describe, expect, it } from "vite-plus/test";

import { childrenOf, joined, parseWhen, unknownVariables, whenText } from "./whenExpression";

const parsed = (text: string) => parseWhen(text)!.When;

describe("when expressions", () => {
  it("reads no text as always, and refuses text that doesn't parse", () => {
    expect(parseWhen("  ")).toEqual({ When: undefined });
    expect(parseWhen("terminalFocus &&")).toBeNull();
  });

  it("writes back what it read, grouped", () => {
    const text = whenText(parsed("!(terminalFocus || previewOpen) && isWeb"));
    expect(text).toBe("!(terminalFocus || previewOpen) && isWeb");
    expect(whenText(parsed(text))).toBe(text);
  });

  it("names the variables no command knows", () => {
    expect(unknownVariables(parsed("terminalFocus && (madeUp || !alsoMadeUp)"))).toEqual([
      "alsoMadeUp",
      "madeUp",
    ]);
  });

  it("flattens one operator's chain and joins it again", () => {
    const children = childrenOf(
      parsed("isWeb && terminalFocus && (previewOpen || isDesktop)")!,
      "and",
    );
    expect(children.map(whenText)).toEqual(["isWeb", "terminalFocus", "previewOpen || isDesktop"]);
    expect(whenText(joined(children.slice(1), "and"))).toBe(
      "terminalFocus && (previewOpen || isDesktop)",
    );
  });
});
