import { describe, expect, it } from "vite-plus/test";

import { resolveTrackedFolderInput, trackedFolderDisplayPath } from "./trackedFolders";

describe("resolveTrackedFolderInput", () => {
  it.each([
    [
      "an absolute path that is not listed",
      { query: "/srv/repos/tools/", listedDirectoryPath: null, exactEntryPath: null },
      { path: "/srv/repos/tools", name: "tools" },
    ],
    [
      "a listed directory, which resolves the home prefix",
      { query: "~/code/", listedDirectoryPath: "/home/me/code", exactEntryPath: null },
      { path: "/home/me/code", name: "code" },
    ],
    [
      "an exact entry of the listed directory",
      {
        query: "~/code/tools",
        listedDirectoryPath: "/home/me/code",
        exactEntryPath: "/home/me/code/tools",
      },
      { path: "/home/me/code/tools", name: "tools" },
    ],
    [
      "nothing from a home path without a listing",
      { query: "~/code", listedDirectoryPath: null, exactEntryPath: null },
      null,
    ],
  ])("resolves %s", (_label, input, expected) => {
    expect(resolveTrackedFolderInput({ platform: "linux", ...input })).toEqual(expected);
  });
});

it("shows a folder inside the project relative to it", () => {
  expect(trackedFolderDisplayPath("/code/one/web", "/code/one")).toBe("web");
  expect(trackedFolderDisplayPath("/code/two", "/code/one")).toBe("/code/two");
});
