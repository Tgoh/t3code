import { render } from "@solidjs/web";
import { ProviderInstanceId } from "@t3tools/contracts";
import { createSignal, flush } from "solid-js";
import { TreflexProvider } from "treflex-solid";
import { expect, it } from "vite-plus/test";

import Environment from "./Environment";
import { FolderCatalog } from "./FolderCatalog";
import { Markdown } from "./Markdown";
import { readMarkdownFile } from "./markdownFile";
import OpenThread from "./OpenThread";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { THREAD_ID } from "./testing/threadFixture";
import ThreadSession, { setModelSelection } from "./ThreadSession";

it("shows the skills and models a message names as chips, outside headings, links and code", async () => {
  const server = await connect({ address: THREAD_ID });
  const snapshot = configSnapshot([
    replayProvider({
      skills: [{ name: "review", displayName: "Review", path: "/s/review", enabled: true }],
    }),
  ]);
  await server.sendConfig({
    ...snapshot,
    config: { ...snapshot.config, environment: { capabilities: {} } },
  });
  await server.runtime.dispatch(setModelSelection, server.sessionId(), {
    instanceId: ProviderInstanceId.make("devReplay"),
    model: "showcase",
  });
  const [text, setText] = createSignal("Run **$review** with model:devReplay/showcase");
  const host = document.createElement("div");
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <OpenThread value={server.thread()}>
            <ThreadSession value={server.session()}>
              <FolderCatalog>
                <Markdown text={text()} fromUser={false} />
              </FolderCatalog>
            </ThreadSession>
          </OpenThread>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  const chips = () => [...host.querySelectorAll("button")].map((chip) => chip.textContent);
  expect(host.textContent).toBe("Run Review with Showcase");
  expect(chips()).toEqual(["Review", "Showcase"]);

  setText("Run $review now, not $unknown, on model:devReplay/none");
  flush();
  expect(chips()).toEqual(["Review"]);
  expect(host.textContent).toBe("Run Review now, not $unknown, on model:devReplay/none");

  setText("# $review\n\n`$review` [$review](https://example.com)");
  flush();
  expect(chips()).toEqual([]);
  dispose();
});

const HOST = { Repository: "acme/app", Cwd: "/w", References: null, Emoji: false, Breaks: false };

const NAMED = "**$1.15** for $review on model:devReplay/showcase";
const PLAIN = "$1.15 for $review on model:devReplay/showcase";
const FILE = {
  Cwd: "/w",
  BaseDir: "/w",
  Read: () => readMarkdownFile(NAMED),
  OpenFragment: () => {},
};

it.each([
  ["a pull request or issue", { host: HOST }, "$1.15 for $review on Showcase"],
  ["one shown with no thread", { host: HOST, threadless: true }, "$1.15 for $review on Showcase"],
  ["a workflow's text", { threadless: true }, PLAIN],
  ["a file", { files: FILE }, PLAIN],
])("formats %s outside the chat, with no skills as chips", async (_, props, shown) => {
  const server = await connect({ address: THREAD_ID });
  const snapshot = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...snapshot,
    config: { ...snapshot.config, environment: { capabilities: {} } },
  });
  const host = document.createElement("div");
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <OpenThread value={server.thread()}>
            <ThreadSession value={server.session()}>
              <Markdown text={NAMED} fromUser={false} {...props} />
            </ThreadSession>
          </OpenThread>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  expect(host.textContent).toBe(shown);
  expect(host.querySelector("strong")?.textContent).toBe("$1.15");
  expect(host.querySelectorAll("button")).toHaveLength(shown === PLAIN ? 0 : 1);
  dispose();
});
