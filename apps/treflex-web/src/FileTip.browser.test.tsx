import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { implementation } from "treflex";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import {
  assetUrlEffect,
  fileKindsEffect,
  fileSizeEffect,
  openInFileManagerEffect,
} from "./Infrastructure/commandEffects";
import { clockNowEffect } from "./Infrastructure/preferences";
import { serverFailure } from "./Infrastructure/serverError";
import { Markdown } from "./Markdown";
import { featureTree } from "./testing/featureTree";
import { TooltipHost } from "./ui/Tooltip";

vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => "/repo" }));

const ICON = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'/>";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

function show(text: string, os: string, icon: string | null = ICON) {
  const sized: string[] = [];
  const opened: { Path: string; Reveal?: boolean | undefined }[] = [];
  const signed: unknown[] = [];
  const { Features } = featureTree(
    {
      Environment: {
        Hostname: "localhost",
        Replica: {
          $Id: "Tree/Replica",
          Shell: { $Id: "Tree/Shell", Threads: {}, Projects: {} },
          Config: {
            availableEditors: ["file-manager"],
            environment: { platform: { os }, capabilities: {} },
          },
        },
      },
      Thread: { Thread: { id: "thread-1", projectId: "p", worktreePath: null } },
    },
    {
      implementations: [
        implementation(fileKindsEffect, ({ Paths }) => Paths.map(() => "file" as const)),
        implementation(fileSizeEffect, ({ Path }) => {
          sized.push(Path);
          return Path.endsWith("lost.ts") ? null : 2048;
        }),
        implementation(openInFileManagerEffect, ({ Path, Reveal }) => {
          opened.push({ Path, Reveal });
        }),
        implementation(assetUrlEffect, (({ Resource }: { Resource: unknown }) => {
          signed.push(Resource);
          if (icon === null) throw serverFailure("gone");
          return { Url: icon, ExpiresAt: Number.MAX_SAFE_INTEGER };
        }) as never),
        implementation(clockNowEffect, () => 0),
      ],
    },
  );
  const host = document.body.appendChild(document.createElement("div"));
  host.style.padding = "80px";
  cleanups.push(
    render(
      () => (
        <Features>
          <Markdown text={text} fromUser={false} />
          <TooltipHost />
        </Features>
      ),
      host,
    ),
  );
  flush();
  return { host, sized, opened, signed };
}

it("adds a file's size to its tooltip, asked for only once the tooltip opens", async () => {
  const { sized } = show("`src/a.ts:4` and `src/lost.ts`", "linux");
  expect(sized).toEqual([]);
  await userEvent.hover(page.getByRole("button", { name: "a.ts · L4" }));
  await vi.waitFor(() =>
    expect(page.getByRole("tooltip").element().textContent).toBe("/repo/src/a.ts:4 · 2 KB"),
  );
  expect(sized).toEqual(["/repo/src/a.ts"]);
  await userEvent.hover(page.getByRole("button", { name: "lost.ts" }));
  await vi.waitFor(() => expect(sized).toEqual(["/repo/src/a.ts", "/repo/src/lost.ts"]));
  await vi.waitFor(() =>
    expect(page.getByRole("tooltip").element().textContent).toBe("/repo/src/lost.ts"),
  );
});

it("shows a Mac app's own icon and opens the app", async () => {
  const { host, opened, signed } = show("`build/Demo.app`", "darwin");
  await vi.waitFor(() => expect(host.querySelector("img")?.checkVisibility()).toBe(true));
  expect(signed).toEqual([
    { _tag: "native-app-icon", app: { _tag: "app-path", path: "/repo/build/Demo.app" } },
  ]);
  await page.getByRole("button", { name: "Demo.app" }).click();
  await vi.waitFor(() => expect(opened).toEqual([{ Path: "/repo/build/Demo.app", Reveal: false }]));
  await page.getByRole("button", { name: "Demo.app" }).click({ button: "right" });
  await expect.element(page.getByRole("menuitem", { name: "Open app" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Download" }).query()).toBeNull();
});

it("shows a folder for an app whose icon can't be read, and no app elsewhere than a Mac", async () => {
  const { host } = show("`build/Demo.app`", "darwin", null);
  await expect.element(page.getByRole("button", { name: "Demo.app" })).toBeVisible();
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("button svg")!.checkVisibility()).toBe(true);
  const other = show("`build/Demo.app`", "linux");
  expect(other.signed).toEqual([]);
});
