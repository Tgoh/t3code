import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { held, implementation, settled } from "treflex";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { delayEffect } from "./Infrastructure/delay";
import { storeDraftEffect } from "./Infrastructure/draftMemory";
import { PendingApproval, PendingQuestion } from "./RequestViews";
import { featureTree } from "./testing/featureTree";
import { setQuestionIndex } from "./ThreadSession";

vi.mock("./Markdown", () => ({ Markdown: () => null }));
vi.mock("./TimelineRows", () => ({ WORK_ICON: "" }));
let permissions: string[] = [];

/** A thread with one pending request, asked for by `item`. */
const pendingRequest = (kind: string, item: Record<string, unknown>) =>
  featureTree(
    {
      Environment: { Session: { authenticated: true, permissions } },
      Thread: {
        RuntimeRequests: {
          "r-1": {
            $Id: "Request/r-1",
            id: "r-1",
            kind,
            status: "pending",
            responseCapability: { type: "live" },
          },
        },
        TurnItems: { "item-1": { id: "item-1", requestId: "r-1", ...item } },
        Timeline: ["item-1"],
      },
    },
    { implementations: [held(delayEffect), implementation(storeDraftEffect, () => undefined)] },
  );

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

function showApproval(fields: Record<string, unknown>) {
  const { runtime, Features } = pendingRequest("command", {
    type: "approval_request",
    requestKind: "command",
    status: "waiting",
    ...fields,
  });
  const request = runtime.state.Thread.RuntimeRequests["r-1"]!;
  const host = document.createElement("div");
  document.body.append(host);
  disposers.push(
    render(
      () => (
        <Features>
          <PendingApproval state={request} />
        </Features>
      ),
      host,
    ),
  );
  flush();
  return host;
}

describe("a pending approval", () => {
  it("names the characters a screen wouldn't draw", () => {
    const host = showApproval({ prompt: "echo \u001B[31mred" });
    const named = [...host.querySelectorAll("code span")].map((span) => span.textContent);
    expect(named).toEqual(["\\e"]);
    expect(host.querySelector("code")?.textContent).toBe("echo \\e[31mred");
  });

  it("cuts long text in the middle and shows how it ends", () => {
    const host = showApproval({ prompt: `start ${"x".repeat(200_000)} finish` });
    const boxes = [...host.querySelectorAll("code")];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]?.textContent?.startsWith("start ")).toBe(true);
    expect(boxes[1]?.textContent?.endsWith(" finish")).toBe(true);
    expect(host.textContent).toContain("characters in the middle are not shown.");
  });

  it("shows a push hooks approval's branch and hooks", () => {
    const host = showApproval({
      prompt: "Run this repository's push hooks on main?",
      pushHooks: {
        branch: "main",
        files: [".husky/pre-push"],
        commands: [{ name: "lint", command: "vp lint" }],
      },
    });
    expect(host.textContent).toContain("Run this repository's push hooks?");
    const rows = [...host.querySelectorAll("dt")].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent,
    ]);
    expect(rows).toEqual([
      ["Branch", "main"],
      ["Hook file", ".husky/pre-push"],
      ["Configured hook", "lintvp lint"],
    ]);
  });

  const projectOptions = [
    { decision: "decline", label: "Decline" },
    { decision: "acceptAlways", label: "Always allow npm test in app", scope: "project" },
    { decision: "accept", label: "Approve" },
  ];

  it("offers a project-scoped option as always allowing in this project", () => {
    permissions = ["settings:write"];
    const host = showApproval({ prompt: "npm test", options: projectOptions });
    const labels = [...host.querySelectorAll("button")].map((button) => button.textContent);
    expect(labels).toEqual(["Decline", "Always allow in this project", "Approve"]);
  });

  it("leaves the project-scoped option out for a session that can't write settings", () => {
    permissions = ["orchestration:operate"];
    const host = showApproval({ prompt: "npm test", options: projectOptions });
    const labels = [...host.querySelectorAll("button")].map((button) => button.textContent);
    expect(labels).toEqual(["Decline", "Approve"]);
  });
});

function question(id: string) {
  return {
    id,
    header: `Header ${id}`,
    question: `Question ${id}?`,
    multiSelect: false,
    options: [
      { label: `${id} one`, description: "" },
      { label: `${id} two`, description: "" },
    ],
  };
}

function showQuestion() {
  const { runtime, Features } = pendingRequest("user_input", {
    type: "user_input_request",
    questions: [question("a"), question("b")],
  });
  const request = runtime.state.Thread.RuntimeRequests["r-1"]!;
  const host = document.createElement("div");
  document.body.append(host);
  disposers.push(
    render(
      () => (
        <Features>
          <PendingQuestion state={request} composer={() => <textarea data-composer-editor="" />} />
        </Features>
      ),
      host,
    ),
  );
  flush();
  const answers = async () => {
    await settled();
    return runtime.state.Session.QuestionAnswers;
  };
  return { host, answerBox: host.querySelector("textarea")!, runtime, answers };
}

function press(target: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const badges = (host: Element) => [...host.querySelectorAll("kbd")].map((kbd) => kbd.textContent);

describe("a pending question's keys", () => {
  it("picks an option with Alt and a digit in the answer box, where a bare digit types", async () => {
    const { answerBox, answers } = showQuestion();
    expect(press(answerBox, { key: "2", code: "Digit2" }).defaultPrevented).toBe(false);
    expect(await answers()).toEqual({});
    press(answerBox, { key: "2", code: "Digit2", altKey: true });
    expect(await answers()).toEqual({
      "r-1": { a: { customAnswer: "", selectedOptionValues: ["a two"] } },
    });
  });

  it("shows the modifier on the badges while the answer box has focus", () => {
    const { host, answerBox } = showQuestion();
    expect(badges(host)).toEqual(["1", "2"]);
    answerBox.focus();
    flush();
    expect(badges(host)).toEqual(["Alt+1", "Alt+2"]);
  });

  it("ignores a held digit", async () => {
    const { answers } = showQuestion();
    expect(press(document.body, { key: "1", repeat: true }).defaultPrevented).toBe(true);
    expect(await answers()).toEqual({});
  });

  it("leaves a digit typed in a popup alone", async () => {
    const { answers } = showQuestion();
    const popup = document.createElement("div");
    popup.dataset.slot = "select-popup";
    popup.tabIndex = 0;
    document.body.append(popup);
    press(popup, { key: "1" });
    expect(await answers()).toEqual({});
  });

  it("starts the next question scrolled to the top", async () => {
    const { host, runtime } = showQuestion();
    const scroller = host.querySelector<HTMLElement>(".overflow-auto")!;
    scroller.scrollTop = 40;
    await runtime.dispatch(setQuestionIndex, runtime.state.Session, "r-1", 1);
    flush();
    expect(host.querySelector(".overflow-auto")?.scrollTop).toBe(0);
  });
});
