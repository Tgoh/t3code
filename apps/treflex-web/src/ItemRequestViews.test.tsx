import { render } from "@solidjs/web";
import {
  AuthAccessWriteScope,
  AuthAdministrativeClientScopes,
  AuthOrchestrationOperateScope,
} from "@t3tools/contracts";
import { flush } from "solid-js";
import { implementation, settled } from "treflex";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  answerFeedbackEffect,
  answerHandoffEffect,
  handoffOptionsEffect,
  type IHandoffOptions,
} from "./Infrastructure/commandEffects";
import { fillSecretCard } from "./Infrastructure/pendingKeys";
import type { IWireTurnItem } from "./Infrastructure/wire";
import { ItemRequestRow } from "./ItemRequestViews";
import { featureTree } from "./testing/featureTree";

const answerFeedback = vi.fn((_effect: object) => null);
const answerHandoff = vi.fn((_effect: object) => undefined);
const handoffOptions = vi.fn((_effect: object) => targets);
const NO_TARGETS: IHandoffOptions = { Options: [], Scratch: false };
let targets = NO_TARGETS;
let rows: Record<string, { visibility: string }> = {};
let permissions: string[] = [...AuthAdministrativeClientScopes];
let peerLinks = true;

vi.mock("./ComposerMenus", () => ({ RUNTIME_MODE_CONFIG: {} }));

Element.prototype.getAnimations ??= () => [];

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  rows = {};
  permissions = [...AuthAdministrativeClientScopes];
  peerLinks = true;
  targets = NO_TARGETS;
  vi.clearAllMocks();
});

const buttonNamed = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === name);

function show(item: Record<string, unknown>) {
  const host = document.createElement("div");
  document.body.append(host);
  const { Features } = featureTree(
    {
      Environment: {
        Session: { authenticated: true, permissions },
        Replica: {
          $Id: "Tree/Replica",
          Config: { environment: { capabilities: { peerLinks } } },
        },
      },
      Thread: { Rows: rows, ItemRequests: { "item-1": { $Id: "entity-1", id: "item-1" } } },
    },
    {
      implementations: [
        implementation(answerFeedbackEffect, answerFeedback),
        implementation(answerHandoffEffect, answerHandoff),
        implementation(handoffOptionsEffect, handoffOptions),
      ],
    },
  );
  disposers.push(
    render(
      () => (
        <Features>
          <ItemRequestRow id="item-1" item={{ id: "item-1", ...item } as IWireTurnItem} />
        </Features>
      ),
      host,
    ),
  );
  flush();
  return host;
}

const secret = (fields: Record<string, unknown> = {}) => ({
  type: "secret_request",
  threadId: "thread-1",
  status: "waiting",
  secretStatus: "pending",
  label: "API key",
  reason: "",
  ...fields,
});

const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  flush();
};

const saveButton = (host: HTMLElement) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === "Save securely")!;

describe("a secret request", () => {
  it("can be saved with only its optional fields empty", () => {
    const host = show(
      secret({
        fields: [
          { name: "key", label: "Key" },
          { name: "note", label: "Note", secret: false, optional: true },
        ],
      }),
    );
    const [key] = host.querySelectorAll("input");
    expect(saveButton(host).disabled).toBe(true);
    type(key!, "sk-1");
    expect(saveButton(host).disabled).toBe(false);
  });

  it("takes a key pasted into the message box in its first empty secret field", () => {
    const host = show(
      secret({
        fields: [
          { name: "email", label: "Email", secret: false },
          { name: "key", label: "Key" },
        ],
      }),
    );
    const [email, key] = host.querySelectorAll("input");
    expect(fillSecretCard("thread-2", "made-up")).toBe(false);
    expect(fillSecretCard("thread-1", "made-up")).toBe(true);
    expect([email!.value, key!.value]).toEqual(["", "made-up"]);
    expect(document.activeElement).toBe(key);
    expect(fillSecretCard("thread-1", "second")).toBe(false);
    expect(key!.value).toBe("made-up");
  });

  it("keeps its reason's line breaks, with the sign-in link inside it in place of an open button", () => {
    const host = show(
      secret({
        reason: "Create one at https://platform.example.com/keys.\nThen paste it here.",
        url: "https://platform.example.com/keys",
      }),
    );
    const reason = [...host.querySelectorAll("p")].find((p) => p.textContent?.includes("Create"))!;
    expect(reason.className).toContain("whitespace-pre-line");
    expect(reason.textContent).toBe("Create one at platform.example.com.\nThen paste it here.");
    expect(reason.querySelector("a")?.getAttribute("href")).toBe(
      "https://platform.example.com/keys",
    );
    expect(host.textContent).not.toContain("Open ");
  });

  it("shows a label written as a variable name before the value", () => {
    const host = show(secret({ label: "OPENAI_API_KEY" }));
    const control = host.querySelector('[data-slot="input-control"]')!.parentElement!;
    expect(control.textContent).toContain("OPENAI_API_KEY");
    const plain = show(secret({ label: "Your API key" }));
    expect(plain.querySelector('[data-slot="input-control"]')!.parentElement!.textContent).toBe("");
  });

  it("wraps a long name once answered, so the outcome stays visible", () => {
    const host = show(secret({ secretStatus: "saved", label: "A_VERY_LONG_SECRET_NAME" }));
    const label = [...host.querySelectorAll("span")].find((span) =>
      span.textContent?.startsWith("A_VERY_LONG_SECRET_NAME · "),
    )!;
    expect(label.className).toContain("wrap-anywhere");
    expect(label.className).not.toContain("truncate");
  });
});

const outline = {
  turns: 1,
  textTurns: 0,
  truncated: false,
  entries: [{ turn: 1, type: "user", length: 12 }],
};

const feedback = (fields: Record<string, unknown> = {}) => ({
  type: "feedback_request",
  threadId: "thread-1",
  status: "waiting",
  feedbackStatus: "pending",
  preview: {
    kind: "bug",
    subject: "The diff panel",
    expected: "It opens",
    actual: "It stays shut",
    workaround: "",
    trace: outline,
  },
  conversationTrace: {
    ...outline,
    textTurns: 1,
    entries: [{ turn: 1, type: "user", length: 12, text: "Open the diff" }],
  },
  ...fields,
});

describe("a feedback request", () => {
  it("asks before sending, previewing exactly what Send sends", async () => {
    const host = show(feedback());
    expect(host.textContent).toContain("Send this report to the T3 team?");
    expect(host.textContent).toContain("The diff panel");
    expect(host.textContent).toContain("It stays shut");
    expect(host.textContent).not.toContain("Did instead");
    buttonNamed(host, "Outline of 1 recent turn, no message text")!.click();
    flush();
    expect(host.textContent).not.toContain("Open the diff");

    host.querySelector<HTMLButtonElement>('[role="switch"]')!.click();
    flush();
    expect(host.textContent).toContain("Open the diff");
    const answered = (answer: "send" | "decline") =>
      expect.objectContaining({
        EnvironmentId: "env-1",
        Input: { threadId: "thread-1", turnItemId: "item-1", answer, includeConversation: true },
      });
    buttonNamed(host, "Send")!.click();
    await settled();
    expect(answerFeedback.mock.calls.map(([effect]) => effect)).toEqual([answered("send")]);
    buttonNamed(host, "Don't send")!.click();
    await settled();
    expect(answerFeedback.mock.lastCall?.[0]).toEqual(answered("decline"));
  });

  it("once answered, says how and opens to what was sent", () => {
    const host = show(feedback({ feedbackStatus: "declined" }));
    const row = buttonNamed(host, "Feedback for the T3 team · Not sent")!;
    expect(host.textContent).not.toContain("The diff panel");
    row.click();
    flush();
    expect(host.textContent).toContain("The diff panel");
    const sent = show(feedback({ feedbackStatus: "sent" }));
    expect(buttonNamed(sent, "Feedback for the T3 team · Sent")).toBeDefined();
  });

  it("waits in the thread that asked when a fork inherits it", () => {
    rows = { "item-1": { visibility: "inherited" } };
    const host = show(feedback());
    expect(host.textContent).toContain("Waiting in the original thread");
    expect(buttonNamed(host, "Send")).toBeUndefined();
  });
});

const handoff = (fields: Record<string, unknown> = {}) => ({
  type: "handoff_request",
  threadId: "thread-1",
  status: "waiting",
  handoffStatus: "pending",
  environmentId: "env-2",
  projectId: "project-2",
  ...fields,
});

const option = (environmentId: string, label: string, fields: Record<string, unknown> = {}) =>
  ({
    environmentId,
    label,
    projectId: null,
    reason: null,
    ...fields,
  }) as unknown as IHandoffOptions["Options"][number];

describe("a request this session can't answer", () => {
  const link = { type: "link_request", threadId: "thread-1", status: "waiting", reason: "" };
  const FEEDBACK = "Only someone who can run agents on this machine can send or decline it.";
  const MOVE = "Only someone who can run agents on this machine can move it or decline.";
  const LINK = "Only a session that manages access here can answer this.";
  const without = (scope: string) => {
    permissions = AuthAdministrativeClientScopes.filter((held) => held !== scope);
  };

  it("says so, with its buttons off or away", () => {
    without(AuthOrchestrationOperateScope);
    const asked = show(feedback());
    expect(asked.textContent).toContain(FEEDBACK);
    expect(buttonNamed(asked, "Send")!.disabled).toBe(true);
    expect(buttonNamed(asked, "Don't send")!.disabled).toBe(true);
    const move = show(handoff());
    expect(move.textContent).toContain(MOVE);
    expect(buttonNamed(move, "Not now")!.disabled).toBe(true);
    expect(show({ ...link, linkStatus: "pending" }).textContent).not.toContain(LINK);

    without(AuthAccessWriteScope);
    const refused = show({ ...link, linkStatus: "pending" });
    expect(refused.textContent).toContain(LINK);
    expect(refused.querySelector("button")).toBeNull();
    expect(show(feedback()).textContent).not.toContain(FEEDBACK);
    expect(show(handoff()).textContent).not.toContain(MOVE);
  });

  it("can't be a move where the server offers no links", () => {
    peerLinks = false;
    expect(show(handoff()).textContent).toContain(MOVE);
  });
});

describe("a move request", () => {
  it("reads the machines it can move to and moves to the agent's pick with its project", async () => {
    targets = {
      Options: [option("env-2", "Laptop"), option("env-3", "Server", { reason: "Offline" })],
      Scratch: false,
    };
    const host = show(handoff());
    await settled();
    expect(handoffOptions).toHaveBeenCalled();
    expect(host.textContent).toContain("Move this thread to another machine?");
    expect(host.querySelector('[data-slot="select-trigger"]')?.textContent).toContain("Laptop");
    const answered = (Answer: object) =>
      expect.objectContaining({
        EnvironmentId: "env-1",
        ThreadId: "thread-1",
        ItemId: "item-1",
        Answer,
      });
    buttonNamed(host, "Move")!.click();
    await settled();
    expect(answerHandoff.mock.calls.map(([effect]) => effect)).toEqual([
      answered({ Kind: "move", EnvironmentId: "env-2", ProjectId: "project-2" }),
    ]);
    buttonNamed(host, "Not now")!.click();
    await settled();
    expect(answerHandoff.mock.lastCall?.[0]).toEqual(answered({ Kind: "decline" }));
  });

  it("needs a project picked where the target asks for one", async () => {
    targets = {
      Options: [
        option("env-3", "Server", {
          projectSelectionRequired: true,
          projectChoices: [{ id: "p-1", title: "App", workspaceRoot: "/srv/app" }],
        }),
      ],
      Scratch: false,
    };
    const host = show(handoff({ environmentId: "env-3", projectId: undefined }));
    await settled();
    expect(buttonNamed(host, "Move")!.disabled).toBe(true);
    expect(host.querySelectorAll('[data-slot="select-trigger"]')[1]?.textContent).toContain(
      "Choose a project",
    );
  });

  it("says how it was answered", () => {
    expect(
      show(handoff({ handoffStatus: "accepted", acceptedLabel: "Laptop" })).textContent,
    ).toContain("Move this thread · Accepted for Laptop");
    expect(show(handoff({ handoffStatus: "declined" })).textContent).toContain(
      "Move this thread · Declined",
    );
    expect(show(handoff({ handoffStatus: "cancelled" })).textContent).toContain(
      "Move this thread · Closed",
    );
  });
});
