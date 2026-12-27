import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { TreflexProvider } from "treflex-solid";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import { Composer } from "./Composer";
import Dictation from "./Dictation";
import Environment from "./Environment";
import { FolderCatalog } from "./FolderCatalog";
import { changePendingKeys, pendingKeys, takesPastedKey } from "./Infrastructure/pendingKeys";
import { configSnapshot, connect, replayProvider } from "./testing/server";
import { emptyProjection, snapshotOf, THREAD_ID } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

const KEY = `ghp_${"aB3dEF5gH7jK9mN1pQ2r".repeat(2).slice(0, 36)}`;
const OTHER = `ghp_${"zY8xWV6uT4sR2qP0oN9m".repeat(2).slice(0, 36)}`;
const fileOf = (nth: number) => `/secrets/files/${String(nth).padStart(32, "0")}`;

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
  changePendingKeys(THREAD_ID, () => []);
});

async function composer(
  options: { store?: (value: string) => string | null; offers?: boolean } = {},
) {
  // At the runner's phone width the box starts collapsed, and its editor can't take focus.
  await page.viewport(1000, 700);
  const stored: string[] = [];
  const startTurn = vi.fn();
  const server = await connect({
    commands: {
      startTurn,
      storeSecret: (effect: { Value: string }) => {
        stored.push(effect.Value);
        return options.store === undefined ? fileOf(stored.length) : options.store(effect.Value);
      },
    },
  });
  const snapshot = configSnapshot([replayProvider()]);
  await server.sendConfig({
    ...snapshot,
    config: {
      ...snapshot.config,
      environment: { capabilities: {} },
      pastedSecretFiles: options.offers !== false,
    },
  });
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  await server.sendThread({ kind: "synchronized" });
  const host = document.body.appendChild(document.createElement("div"));
  disposers.push(
    render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <Dictation value={server.environment().Local.Dictation}>
              <ThreadSession value={server.session()}>
                <FolderCatalog>
                  <Composer />
                </FolderCatalog>
              </ThreadSession>
            </Dictation>
          </Environment>
        </TreflexProvider>
      ),
      host,
    ),
  );
  flush();
  const editor = host.querySelector<HTMLElement>("[data-composer-editor]")!;
  const button = (name: string | RegExp) =>
    [...document.querySelectorAll("button")].filter((entry) =>
      typeof name === "string" ? entry.textContent === name : name.test(entry.textContent ?? ""),
    );
  return {
    server,
    stored,
    startTurn,
    editor,
    button,
    draft: () => server.session().Draft,
    paste: (text: string) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      editor.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
      flush();
    },
    press: (name: string | RegExp, nth = 0) => {
      button(name)[nth]!.click();
      flush();
    },
  };
}

it("keeps a pasted key out of the message, and sends nothing until it's saved", async () => {
  const at = await composer();
  at.editor.focus();
  await userEvent.keyboard("use ");
  at.paste(`SERVICE_TOKEN=${KEY}\nfor the deploy`);
  expect(at.draft()).toBe("use for the deploy");
  expect(JSON.stringify(at.server.runtime.state)).not.toContain(KEY);
  expect(JSON.stringify([...at.server.stored.Drafts])).not.toContain(KEY);
  await userEvent.keyboard("{Enter}");
  expect(at.startTurn).not.toHaveBeenCalled();

  at.press("Secure key");
  await vi.waitFor(() => expect(at.button("Secure key")).toHaveLength(0));
  expect(at.stored).toEqual([KEY]);
  expect(at.draft()).toContain("use for the deploy ");
  expect(at.draft()).toContain("SERVICE_TOKEN");
  expect(at.draft()).toContain(fileOf(1));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(at.startTurn).toHaveBeenCalledOnce());
});

it("asks before two keys share a name, and replaces the first with the second", async () => {
  const at = await composer();
  at.paste(`SERVICE_TOKEN=${KEY}`);
  at.paste(`SERVICE_TOKEN=${OTHER}`);
  expect(at.button("Secure all (2)")[0]!.disabled).toBe(true);
  at.press("SERVICE_TOKEN", 1);
  at.press("Replace existing");
  expect(pendingKeys(THREAD_ID).map((key) => key.Value)).toEqual([OTHER]);
  expect(at.button("Secure key")[0]!.disabled).toBe(false);
});

it("keeps the keys the server couldn't save, and adds the ones it did", async () => {
  const at = await composer({ store: (value) => (value === KEY ? fileOf(1) : null) });
  at.paste(`FIRST_TOKEN=${KEY}\nSECOND_TOKEN=${OTHER}`);
  at.press("Secure all (2)");
  await vi.waitFor(() => expect(at.button("Secure key")).toHaveLength(1));
  expect(pendingKeys(THREAD_ID).map((key) => key.Name)).toEqual(["SECOND_TOKEN"]);
  expect(at.draft()).toContain("FIRST_TOKEN");
  expect(at.draft()).not.toContain("SECOND_TOKEN");
});

it("puts the key in the message only after a second confirmation", async () => {
  const at = await composer();
  at.paste(`SERVICE_TOKEN=${KEY}`);
  at.press("SERVICE_TOKEN");
  at.press("Paste as is");
  expect(at.draft()).toBe("");
  at.press("Paste as is");
  expect(at.draft()).toBe(`SERVICE_TOKEN=${KEY}`);
  expect(pendingKeys(THREAD_ID)).toEqual([]);
});

it("fills a waiting secret card with a key pasted on its own, but not one beside other text", async () => {
  const at = await composer();
  const fill = vi.fn(() => true);
  disposers.push(takesPastedKey(THREAD_ID, fill));
  at.paste(`${KEY}\nand more`);
  expect(fill).not.toHaveBeenCalled();
  at.press("Secure key");
  await vi.waitFor(() => expect(at.button("Secure key")).toHaveLength(0));
  at.paste(KEY);
  expect(fill.mock.calls).toEqual([[KEY]]);
  expect(pendingKeys(THREAD_ID)).toEqual([]);
});

it("leaves the key as text where the server can't keep it", async () => {
  const at = await composer({ offers: false });
  at.paste(`SERVICE_TOKEN=${KEY}`);
  expect(at.draft()).toContain(KEY);
  expect(pendingKeys(THREAD_ID)).toEqual([]);
});
