import { render } from "@solidjs/web";
import { createStore, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { PendingApproval, PendingQuestion } from "./RequestViews";

const request = {
  state: { id: "r-1", kind: "command", responseCapability: { type: "live" } },
  answerRequest: vi.fn(),
  answerError: () => null,
};
let item: Record<string, unknown> = {};

vi.mock("treflex-solid", async (original) => ({
  ...(await original<typeof import("treflex-solid")>()),
  useInFlight: () => () => false,
}));
vi.mock("./Markdown", () => ({ Markdown: () => null }));
vi.mock("./TimelineRows", () => ({ RowIcon: () => null }));
const [sessionState, setSession] = createStore({
  QuestionAnswers: {} as Record<string, never>,
  QuestionIndex: {} as Record<string, number>,
});
const session = { state: sessionState, chooseQuestionOption: vi.fn() };
vi.mock("./ThreadSession", () => ({ default: { use: () => session } }));
let permissions: string[] = [];
vi.mock("./Environment", () => ({
  default: { use: () => ({ state: { Session: { authenticated: true, permissions } } }) },
}));
vi.mock("./OpenThread", () => ({
  default: {
    use: () => ({
      state: { EnvironmentId: "env-1", ThreadId: "thread-1" },
      requestItems: () => ({ "r-1": item }),
    }),
  },
}));
vi.mock("./RuntimeRequest", async (original) => ({
  ...(await original<typeof import("./RuntimeRequest")>()),
  default: {
    provider: (component: (props: object) => unknown) => (props: object) => component(props),
    use: () => request,
  },
}));

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

function showApproval(fields: Record<string, unknown>) {
  item = { type: "approval_request", requestKind: "command", status: "waiting", ...fields };
  const host = document.createElement("div");
  document.body.append(host);
  disposers.push(render(() => <PendingApproval state={request.state as never} />, host));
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
  request.state = { id: "r-1", kind: "user_input", responseCapability: { type: "live" } };
  item = { type: "user_input_request", questions: [question("a"), question("b")] };
  const host = document.createElement("div");
  document.body.append(host);
  disposers.push(
    render(
      () => (
        <PendingQuestion
          state={request.state as never}
          composer={() => <textarea data-composer-editor="" />}
        />
      ),
      host,
    ),
  );
  flush();
  return { host, answerBox: host.querySelector("textarea")! };
}

function press(target: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const badges = (host: Element) => [...host.querySelectorAll("kbd")].map((kbd) => kbd.textContent);

describe("a pending question's keys", () => {
  afterEach(() => {
    session.chooseQuestionOption.mockClear();
    setSession((draft) => {
      draft.QuestionIndex = {};
    });
  });

  it("picks an option with Alt and a digit in the answer box, where a bare digit types", () => {
    const { answerBox } = showQuestion();
    expect(press(answerBox, { key: "2", code: "Digit2" }).defaultPrevented).toBe(false);
    expect(session.chooseQuestionOption).not.toHaveBeenCalled();
    press(answerBox, { key: "2", code: "Digit2", altKey: true });
    expect(session.chooseQuestionOption).toHaveBeenCalledWith(
      "r-1",
      expect.anything(),
      "a",
      "a two",
    );
  });

  it("shows the modifier on the badges while the answer box has focus", () => {
    const { host, answerBox } = showQuestion();
    expect(badges(host)).toEqual(["1", "2"]);
    answerBox.focus();
    flush();
    expect(badges(host)).toEqual(["Alt+1", "Alt+2"]);
  });

  it("ignores a held digit", () => {
    showQuestion();
    expect(press(document.body, { key: "1", repeat: true }).defaultPrevented).toBe(true);
    expect(session.chooseQuestionOption).not.toHaveBeenCalled();
  });

  it("leaves a digit typed in a popup alone", () => {
    showQuestion();
    const popup = document.createElement("div");
    popup.dataset.slot = "select-popup";
    popup.tabIndex = 0;
    document.body.append(popup);
    press(popup, { key: "1" });
    expect(session.chooseQuestionOption).not.toHaveBeenCalled();
  });

  it("starts the next question scrolled to the top", () => {
    const { host } = showQuestion();
    const scroller = host.querySelector<HTMLElement>(".overflow-auto")!;
    scroller.scrollTop = 40;
    setSession((draft) => {
      draft.QuestionIndex["r-1"] = 1;
    });
    flush();
    expect(host.querySelector(".overflow-auto")?.scrollTop).toBe(0);
  });
});
