import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { IWireTurnItem } from "./Infrastructure/wire";
import { ItemRequestRow } from "./ItemRequestViews";

const request = {
  state: { id: "item-1", $Id: "entity-1" },
  answerSecret: vi.fn(async () => true),
  answerLink: vi.fn(async () => true),
  answerFeedback: vi.fn(async () => true),
  answerHandoff: vi.fn(async () => true),
  itemAnswerError: () => null,
};

const thread = {
  state: {
    EnvironmentId: "env-1",
    ThreadId: "thread-1",
    Rows: {} as Record<string, { visibility: string }>,
    ItemRequests: { "item-1": request.state } as Record<string, unknown>,
  },
};

const targets = {
  state: { Options: null as unknown[] | null, Scratch: false, Error: null as string | null },
  dispatch: vi.fn(),
};

vi.mock("treflex-solid", async (original) => ({
  ...(await original<typeof import("treflex-solid")>()),
  useInFlight: () => () => false,
  useComponentState: () => targets,
}));
vi.mock("./ComposerMenus", () => ({ RUNTIME_MODE_CONFIG: {} }));
vi.mock("./OpenThread", () => ({ default: { use: () => thread } }));
vi.mock("./ItemRequest", async (original) => ({
  ...(await original<typeof import("./ItemRequest")>()),
  default: {
    provider: (component: (props: object) => unknown) => (props: object) => component(props),
    use: () => request,
  },
}));

Element.prototype.getAnimations ??= () => [];

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  thread.state.Rows = {};
  vi.clearAllMocks();
});

const buttonNamed = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === name);

function show(item: Record<string, unknown>) {
  const host = document.createElement("div");
  document.body.append(host);
  disposers.push(
    render(
      () => <ItemRequestRow id="item-1" item={{ id: "item-1", ...item } as IWireTurnItem} />,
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
  it("asks before sending, previewing exactly what Send sends", () => {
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
    buttonNamed(host, "Send")!.click();
    expect(request.answerFeedback).toHaveBeenCalledWith("env-1", "thread-1", "send", true);
    buttonNamed(host, "Don't send")!.click();
    expect(request.answerFeedback).toHaveBeenLastCalledWith("env-1", "thread-1", "decline", true);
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
    thread.state.Rows = { "item-1": { visibility: "inherited" } };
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

const option = (environmentId: string, label: string, fields: Record<string, unknown> = {}) => ({
  environmentId,
  label,
  projectId: null,
  reason: null,
  ...fields,
});

describe("a move request", () => {
  it("reads the machines it can move to and moves to the agent's pick with its project", () => {
    targets.state = {
      Options: [option("env-2", "Laptop"), option("env-3", "Server", { reason: "Offline" })],
      Scratch: false,
      Error: null,
    };
    const host = show(handoff());
    expect(targets.dispatch).toHaveBeenCalled();
    expect(host.textContent).toContain("Move this thread to another machine?");
    expect(host.querySelector('[data-slot="select-trigger"]')?.textContent).toContain("Laptop");
    buttonNamed(host, "Move")!.click();
    expect(request.answerHandoff).toHaveBeenCalledWith("env-1", "thread-1", {
      Kind: "move",
      EnvironmentId: "env-2",
      ProjectId: "project-2",
    });
    buttonNamed(host, "Not now")!.click();
    expect(request.answerHandoff).toHaveBeenLastCalledWith("env-1", "thread-1", {
      Kind: "decline",
    });
  });

  it("needs a project picked where the target asks for one", () => {
    targets.state = {
      Options: [
        option("env-3", "Server", {
          projectSelectionRequired: true,
          projectChoices: [{ id: "p-1", title: "App", workspaceRoot: "/srv/app" }],
        }),
      ],
      Scratch: false,
      Error: null,
    };
    const host = show(handoff({ environmentId: "env-3", projectId: undefined }));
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
