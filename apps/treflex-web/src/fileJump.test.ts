import { describe, expect, it } from "vite-plus/test";

import { createFileJump } from "./fileJump";

const to = (Key: string, Id = 0) => ({ Key, Id });

function jump(listed: string[]) {
  const scrolled: string[] = [];
  const held = createFileJump(
    (key) => listed.includes(key),
    ({ Key }) => scrolled.push(Key),
  );
  return { held, scrolled };
}

describe("a diff's jump to a file", () => {
  it("scrolls once the file is listed, and only once for each request", () => {
    const listed: string[] = [];
    const { held, scrolled } = jump(listed);
    held.request(to("a"));
    expect(scrolled).toEqual([]);
    listed.push("a");
    held.request(to("a"));
    held.request(to("a"));
    expect(scrolled).toEqual(["a"]);
    held.request(to("a", 1));
    expect(scrolled).toEqual(["a", "a"]);
  });

  it("drops a jump still waiting on its file once the reader scrolls", () => {
    const listed: string[] = [];
    const { held, scrolled } = jump(listed);
    held.request(to("a"));
    held.cancel();
    listed.push("a", "b");
    held.request(to("a"));
    expect(scrolled).toEqual([]);
    held.request(to("b"));
    expect(scrolled).toEqual(["b"]);
  });
});
