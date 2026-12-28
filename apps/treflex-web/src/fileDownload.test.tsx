import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { implementation } from "treflex";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import { Markdown } from "./Markdown";
import { featureTree } from "./testing/featureTree";
import { toastManager } from "./ui/toastStore";

vi.mock("./workspaceRoot", () => ({ useWorkspaceRoot: () => () => "/repo" }));

Element.prototype.getAnimations = () => [];

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("downloads a chat link's file from its menu, or says why the server wouldn't", async () => {
  const asked: unknown[] = [];
  const { Features } = featureTree(
    {},
    {
      implementations: [
        implementation(assetUrlEffect, (input) => {
          asked.push(input);
          throw serverFailure("That file is outside the project.");
        }),
      ],
    },
  );
  const toast = vi.spyOn(toastManager, "add");
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () => (
      <Features>
        <Markdown text="See [the parser](/repo/src/parse.ts:4)." fromUser={false} />
      </Features>
    ),
    host,
  );
  host
    .querySelector("a")!
    .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 5, clientY: 5 }));
  flush();
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (entry) => entry.textContent === "Download",
  );
  item!.click();
  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith({
      type: "error",
      title: "Could not download file",
      description: "That file is outside the project.",
    }),
  );
  expect(JSON.stringify(asked)).toContain("/repo/src/parse.ts");
  dispose();
});
