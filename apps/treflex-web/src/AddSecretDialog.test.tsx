import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { settled } from "treflex";
import { TreflexProvider } from "treflex-solid";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { AddSecretDialog } from "./AddSecretDialog";
import Environment from "./Environment";
import { connect } from "./testing/server";
import { emptyProjection, snapshotOf } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";

Element.prototype.getAnimations = () => [];
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const KEY = `ghp_${"aB3dEF5gH7jK9mN1pQ2r".repeat(2).slice(0, 36)}`;

async function dialog(store: () => string | null) {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  const stored: string[] = [];
  const server = await connect({
    commands: {
      storeSecret: (effect: { Value: string }) => {
        stored.push(effect.Value);
        return store();
      },
    },
  });
  await server.open();
  await server.sendThread(snapshotOf(emptyProjection(), 1));
  const onAdd = vi.fn();
  const onClose = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <TreflexProvider value={server.runtime}>
        <Environment value={server.environment()}>
          <ThreadSession value={server.session()}>
            <AddSecretDialog takenNames={["TAKEN"]} onAdd={onAdd} onClose={onClose} />
          </ThreadSession>
        </Environment>
      </TreflexProvider>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const field = (placeholder: string) =>
    document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
  return {
    stored,
    onAdd,
    onClose,
    name: () => field("API_KEY").value,
    type: (placeholder: string, value: string) => {
      const input = field(placeholder);
      input.value = value;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      flush();
    },
    add: () => document.querySelector<HTMLButtonElement>("button[type=submit]")!,
    submit: async () => {
      document
        .querySelector("form")!
        .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
      await settled();
      flush();
    },
  };
}

it("names a pasted key itself, saves only its value and answers with the file", async () => {
  const at = await dialog(() => "/secrets/files/one");
  expect(at.add().disabled).toBe(true);
  at.type("Paste the secret", `CLAUDE_KEY=${KEY}`);
  expect(at.name()).toBe("CLAUDE_KEY");
  await at.submit();
  expect(at.stored).toEqual([KEY]);
  expect(at.onAdd).toHaveBeenCalledWith("CLAUDE_KEY", "/secrets/files/one");
  expect(at.onClose).toHaveBeenCalledTimes(1);
});

it("refuses a name the message has or a shell can't use", async () => {
  const at = await dialog(() => "/secrets/files/one");
  at.type("Paste the secret", "hunter2");
  for (const [name, refused] of [
    ["", true],
    ["TAKEN", true],
    ["my key", true],
    ["MY_KEY", false],
  ] as const) {
    at.type("API_KEY", name);
    expect([name, at.add().disabled]).toEqual([name, refused]);
  }
});

it("stays open with the key in place when it couldn't be saved", async () => {
  const at = await dialog(() => null);
  at.type("Paste the secret", "hunter2");
  at.type("API_KEY", "MY_KEY");
  await at.submit();
  expect(document.querySelector("[role=alert]")!.textContent).toContain("Could not save the key");
  expect(at.add().disabled).toBe(false);
  expect([at.onAdd.mock.calls, at.onClose.mock.calls]).toEqual([[], []]);
});
