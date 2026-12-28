import { describe, expect, it } from "vite-plus/test";

import { withAlias, withTerms } from "./DictionaryEditor";

const words = [{ term: "Treflex", aliases: ["tree flex"] }];
const many = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ term: `word ${index}`, aliases: [] }));

describe("the dictation dictionary", () => {
  it("adds each new term once, tidied, and none already spelled there", () => {
    expect(withTerms(words, " Solid   JS, TREE FLEX\nVite, vite,")).toEqual([
      ...words,
      { term: "Solid JS", aliases: [] },
      { term: "Vite", aliases: [] },
    ]);
    expect(withTerms(words, "treflex, ,")).toBeNull();
  });

  it("refuses what the server would: a long term, or more than 100", () => {
    expect(withTerms([], "x".repeat(51))).toBeNull();
    expect(withTerms(many(99), "one")).toHaveLength(100);
    expect(withTerms(many(99), "one, two")).toBeNull();
  });

  it("adds up to eight misspellings to a term, none of them spelled there already", () => {
    expect(withAlias(words, "Treflex", " tre flex ")).toEqual([
      { term: "Treflex", aliases: ["tree flex", "tre flex"] },
    ]);
    expect(withAlias(words, "Treflex", "treflex")).toBeNull();
    const full = [{ term: "Vite", aliases: "abcdefgh".split("") }];
    expect(withAlias(full, "Vite", "veet")).toBeNull();
  });
});
