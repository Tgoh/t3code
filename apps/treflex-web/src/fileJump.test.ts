import { describe, expect, it } from "vite-plus/test";

import { createFileJump } from "./fileJump";

function jump(listed: string[]) {
  const scrolled: string[] = [];
  const held = createFileJump(
    (key) => listed.includes(key),
    (key) => scrolled.push(key),
  );
  return { held, scrolled };
}

describe("a diff's jump to a file", () => {
  it("scrolls once the file is listed, and only once", () => {
    const listed: string[] = [];
    const { held, scrolled } = jump(listed);
    held.request("a");
    expect(scrolled).toEqual([]);
    listed.push("a");
    held.request("a");
    held.request("a");
    expect(scrolled).toEqual(["a"]);
  });

  it("drops a jump still waiting on its file once the reader scrolls", () => {
    const listed: string[] = [];
    const { held, scrolled } = jump(listed);
    held.request("a");
    held.cancel();
    listed.push("a", "b");
    held.request("a");
    expect(scrolled).toEqual([]);
    held.request("b");
    expect(scrolled).toEqual(["b"]);
  });
});
