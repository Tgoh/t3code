import { describe, expect, it } from "vite-plus/test";

import {
  breadcrumbPathOf,
  fileBreadcrumbs,
  folderMenuEntries,
  isListableHostFolder,
  joinHostPath,
  retainedBreadcrumbTrail,
  trailChildOf,
} from "./filePath";

const paths = (path: string) => fileBreadcrumbs("app", path).map((crumb) => crumb.Path);

describe("a path's breadcrumbs", () => {
  it("start at the project for a workspace path and at the root for a host path", () => {
    expect(fileBreadcrumbs("app", "src/a.ts").map((crumb) => crumb.Label)).toEqual([
      "app",
      "src",
      "a.ts",
    ]);
    expect(paths("C:\\Users\\me")).toEqual(["C:\\", "C:\\Users", "C:\\Users\\me"]);
    expect(paths("~/notes")).toEqual(["~/", "~/notes"]);
    expect(paths("\\\\nas\\share")).toEqual(["\\\\nas", "\\\\nas\\share"]);
  });

  it("keep a workspace folder named ~ apart from the home folder", () => {
    expect(paths("./~/notes")).toEqual(["", "~", "./~/notes"]);
  });

  it("keep the deeper crumbs after going up, and drop them after going elsewhere", () => {
    expect(retainedBreadcrumbTrail("src/lib/a.ts", "src")).toBe("src/lib/a.ts");
    expect(retainedBreadcrumbTrail("src/lib/a.ts", "")).toBe("src/lib/a.ts");
    expect(retainedBreadcrumbTrail("src/lib/a.ts", "docs")).toBe("docs");
    expect(trailChildOf("C:/Users", "C:\\Users\\me\\x.md")).toBe("me");
    expect(trailChildOf("src", "docs/a.md")).toBeNull();
    expect(breadcrumbPathOf("src//lib/")).toBe("src/lib");
  });

  it("offer no listing for a UNC server", () => {
    expect(isListableHostFolder("\\\\nas")).toBe(false);
    expect(isListableHostFolder("\\\\nas\\share")).toBe(true);
    expect(isListableHostFolder("src")).toBe(false);
  });
});

describe("a folder's paths and menu", () => {
  it("joins with the folder's own separator", () => {
    expect(joinHostPath("C:/repo", "src/a.ts")).toBe("C:\\repo\\src\\a.ts");
    expect(joinHostPath("C:\\", "a.ts")).toBe("C:\\a.ts");
    expect(joinHostPath("/repo", "src/a.ts")).toBe("/repo/src/a.ts");
  });

  it("lists folders first, then by name with numbers in order", () => {
    const entries = folderMenuEntries([
      { path: "a10.ts", kind: "file" },
      { path: "zoo", kind: "directory" },
      { path: "a9.ts", kind: "file" },
    ]);
    expect(entries.map((entry) => entry.path)).toEqual(["zoo", "a9.ts", "a10.ts"]);
  });
});
