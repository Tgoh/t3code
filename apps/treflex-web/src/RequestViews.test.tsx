import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { PendingApproval } from "./RequestViews";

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
vi.mock("./ThreadSession", () => ({ default: { use: () => ({}) } }));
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

  it("offers a project-scoped option as always allowing in this project", () => {
    const host = showApproval({
      prompt: "npm test",
      options: [
        { decision: "decline", label: "Decline" },
        { decision: "acceptAlways", label: "Always allow npm test in app", scope: "project" },
        { decision: "accept", label: "Approve" },
      ],
    });
    const labels = [...host.querySelectorAll("button")].map((button) => button.textContent);
    expect(labels).toEqual(["Decline", "Always allow in this project", "Approve"]);
  });
});
