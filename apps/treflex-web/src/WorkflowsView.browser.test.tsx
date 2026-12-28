import type { WorkflowStep } from "@t3tools/contracts";
import { render } from "@solidjs/web";
import { flush, Show } from "solid-js";
import { TreflexProvider, useEntity } from "treflex-solid";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import Dictation from "./Dictation";
import Environment, { type IEnvironment } from "./Environment";
import { startDiffWorkers } from "./testing/diffWorkers";
import { minuteAt, workflowQuestion, workflowRun, workflowsApp } from "./testing/workflows";
import { SidebarSheetContext } from "./viewport";
// The page imports this lazily, which would count against its test's wait.
import "./WorkflowDefinitionsView";
import { WorkflowsView } from "./WorkflowsView";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

function Shown(props: { environment: IEnvironment }) {
  const environmentState = useEntity(() => props.environment);
  return (
    <Show when={environmentState().Local.WorkflowsPage} keyed>
      {(state) => <WorkflowsView state={state} />}
    </Show>
  );
}

async function mount(phone = false) {
  await page.viewport(phone ? 390 : 1280, 800);
  const app = await workflowsApp();
  const host = document.body.appendChild(document.createElement("main"));
  host.style.height = "100vh";
  cleanups.push(
    render(
      () => (
        <TreflexProvider value={app.runtime}>
          <Environment value={app.environment()}>
            <Dictation value={app.environment().Local.Dictation}>
              <SidebarSheetContext
                value={{
                  sheet: () => phone,
                  open: () => false,
                  setOpen: () => {},
                  collapsed: () => false,
                  toggle: () => {},
                  choseThread: () => {},
                }}
              >
                <Shown environment={app.environment()} />
              </SidebarSheetContext>
            </Dictation>
          </Environment>
        </TreflexProvider>
      ),
      host,
    ),
  );
  return app;
}

const two = {
  workflows: [],
  runs: [workflowRun("a", "#1 Crash"), workflowRun("b", "#2 Slow")],
  questions: [workflowQuestion("a", 1), workflowQuestion("b", 2)],
};
const step = (name: string, more: Partial<WorkflowStep> = {}): WorkflowStep => ({
  name,
  kind: "step",
  status: "completed",
  attempts: 1,
  result: null,
  detail: null,
  threadId: null,
  environmentId: null,
  said: null,
  startedAt: minuteAt(1),
  endedAt: minuteAt(4),
  ...more,
});

const selectedRow = () => document.querySelector("[role=option][aria-selected=true]")?.textContent;
const list = () => document.querySelector("[role=listbox]");
const press = (key: string, code = "") => {
  const event = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  flush();
  return event.defaultPrevented;
};

describe("the Workflows page's keys", () => {
  it("answers only on confirm, stays put on failure, moves on after, and ends clear", async () => {
    const app = await mount();
    await app.show(true);
    await app.sendRuns(two);
    app.server.Refusal = "This question is no longer open";
    await expect.element(page.getByText("a: bug or intended?")).toBeVisible();
    await expect.poll(() => document.activeElement).toBe(list());

    await userEvent.keyboard("1");
    await expect.element(page.getByText("Answer Bug? Press")).toBeVisible();
    expect(app.server.Answers).toEqual([]);
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(/This question is no longer open/)).toBeVisible();
    expect(selectedRow()).toContain("#1 Crash");

    app.server.Refusal = null;
    await userEvent.keyboard("1{Enter}");
    await expect.element(page.getByText("b: bug or intended?")).toBeVisible();
    expect(document.querySelector("[role=option]")?.textContent).toContain("Bug");
    expect(document.activeElement).toBe(list());

    await page.getByRole("button", { name: /Intended/ }).click();
    await expect.element(page.getByText("Queue clear.")).toBeVisible();
    expect(app.server.Answers.map((sent) => `${sent.RunId} ${sent.Choice}`)).toEqual([
      "a Bug",
      "a Bug",
      "b Intended",
    ]);
    await expect.poll(() => document.activeElement).toBe(list());
  });

  it("puts the caret in the reason a choice needs, and sends it with Ctrl+Enter", async () => {
    const app = await mount();
    await app.show(true);
    await app.sendRuns({
      ...two,
      questions: [
        workflowQuestion("a", 1, {
          request: {
            title: "Ship it?",
            choices: ["Yes", "No"],
            choiceDetails: [{ value: "No", requireReason: true }],
          },
        }),
      ],
    });
    await expect.element(page.getByText("Ship it?")).toBeVisible();
    await userEvent.keyboard("2");
    const reason = page.getByRole("textbox", { name: "Reason for Ship it?" });
    await expect.element(reason).toHaveFocus();
    await userEvent.keyboard("Too soon 1{Control>}{Enter}{/Control}");
    await expect
      .poll(() => app.server.Answers)
      .toEqual([{ RunId: "a", Name: "triage", Choice: "No", Reason: "Too soon 1" }]);
  });

  it("moves with J on a layout without Latin letters", async () => {
    const app = await mount();
    await app.show(true);
    await app.sendRuns(two);
    await expect.element(page.getByText("a: bug or intended?")).toBeVisible();
    expect(press("о", "KeyJ")).toBe(true);
    await expect.element(page.getByText("b: bug or intended?")).toBeVisible();
    expect(press("л", "KeyK")).toBe(true);
    await expect.element(page.getByText("a: bug or intended?")).toBeVisible();
    expect(press("О", "KeyJ")).toBe(false);
  });

  it("reads a question's run in its place, moves on through runs, and gives focus back", async () => {
    const app = await mount();
    app.server.Details.a = {
      run: two.runs[0]!,
      questions: [two.questions[0]!],
      steps: [step("collect logs", { result: { found: "3 crashes" } })],
    };
    await app.show(true);
    await app.sendRuns(two);
    await expect.element(page.getByText("a: bug or intended?")).toBeVisible();
    await userEvent.keyboard("o");
    const run = page.getByRole("region", { name: "The run" });
    await expect.element(run).toHaveFocus();
    await expect
      .element(page.getByRole("navigation", { name: "Steps so far" }).getByText("collect logs"))
      .toBeVisible();
    await expect.element(page.getByText("3 crashes").last()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(run).not.toBeInTheDocument();
    await expect.poll(() => document.activeElement).toBe(list());

    await page.getByRole("button", { name: /Open run/ }).click();
    await expect.element(run).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("button", { name: /Open run/ })).toHaveFocus();
  });

  it("opens a run's thread over what's picked with L, and backs out a step at a time", async () => {
    const app = await mount();
    app.server.Details.a = {
      run: two.runs[0]!,
      questions: [two.questions[0]!],
      steps: [step("fix it", { kind: "agent", threadId: "agent-1", environmentId: "env-1" })],
      references: [
        {
          kind: "thread",
          key: "agent-1",
          title: "Fix the crash",
          address: { threadId: "agent-1" },
          url: null,
          state: null,
          steps: ["fix it"],
          origin: "step",
        },
      ],
    };
    await app.show(true);
    await app.sendRuns(two);
    const chip = page.getByRole("button", { name: /Fix the crash/ });
    await expect.element(chip).toBeVisible();
    const linked = page.getByRole("region", { name: "Linked item" });

    await userEvent.keyboard("l");
    await expect.element(linked).toHaveFocus();
    await expect.element(page.getByRole("button", { name: /Back to question/ })).toBeVisible();
    await expect.element(chip).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: /Intended/ })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(linked).not.toBeInTheDocument();
    await expect.poll(() => document.activeElement).toBe(list());

    await chip.click();
    await expect.element(linked).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(chip).toHaveFocus();

    await userEvent.keyboard("{Escape}o");
    const run = page.getByRole("region", { name: "The run" });
    await expect.element(run).toHaveFocus();
    await userEvent.keyboard("l");
    await expect.element(linked).toHaveFocus();
    await expect.element(page.getByRole("button", { name: /Back to run/ })).toBeVisible();
    expect(document.querySelector("[data-run-layer]")!.matches("[inert]")).toBe(true);
    await userEvent.keyboard("{Escape}");
    await expect.element(run).toHaveFocus();
    await userEvent.keyboard("lj");
    await expect.element(linked).not.toBeInTheDocument();
    expect(selectedRow()).toContain("#2 Slow");
  });

  it("keeps each row's age up with the clock", async () => {
    const app = await mount();
    app.device.Now = Date.parse(minuteAt(3));
    app.clock.changed();
    await app.show(true);
    await app.sendRuns({ ...two, questions: [workflowQuestion("a", 1)] });
    await expect.element(page.getByRole("option", { name: /2m ago/ })).toBeVisible();
    app.device.Now = Date.parse(minuteAt(6));
    app.clock.changed();
    await expect.element(page.getByRole("option", { name: /5m ago/ })).toBeVisible();
  });

  it("keeps the picked row in the page and in view through a long list", async () => {
    const app = await mount();
    const runs = Array.from({ length: 300 }, (_, index) =>
      workflowRun(`r${index}`, `Run ${index}`),
    );
    await app.show(false);
    await app.sendRuns({ workflows: [], runs, questions: [] });
    await expect.element(page.getByRole("option", { name: /Run 0/ })).toBeVisible();
    expect(document.querySelectorAll("[role=option]").length).toBeLessThan(80);
    for (let at = 0; at < 60; at += 1) press("j");
    await expect.element(page.getByRole("option", { name: /Run 60 / })).toBeInViewport();
    list()!.scrollTop = 6000;
    await expect.element(page.getByRole("option", { name: /Run 190/ })).toBeVisible();
    expect(document.getElementById(list()!.getAttribute("aria-activedescendant")!)).not.toBeNull();
  });
});

describe("a workflow file", () => {
  startDiffWorkers("light");

  it("is saved with Ctrl+S from the editor, and marked where the server refuses it", async () => {
    const app = await mount();
    app.server.Files = { "a.ts": "const one = 1;\n" };
    app.server.Change = { changed: false, problems: [{ message: "Unexpected token", line: 1 }] };
    await app.showFiles("a.ts");
    const root = () => document.querySelector("diffs-container")?.shadowRoot;
    await expect.poll(() => root()?.querySelector("[data-content][contenteditable]")).toBeTruthy();
    const save = page.getByRole("button", { name: "Save" });
    await expect.element(save).toBeDisabled();

    await userEvent.click(root()!.querySelector("[data-line]")!);
    await userEvent.keyboard("{End}// two");
    await expect.element(save).toBeEnabled();
    await userEvent.keyboard("{Control>}s{/Control}");
    await expect.element(page.getByText("Not saved. Nothing changed on the server.")).toBeVisible();
    await expect.element(page.getByText("Line 1:")).toBeVisible();

    app.server.Change = { changed: true, problems: [] };
    await userEvent.keyboard("{Control>}s{/Control}");
    await expect.element(page.getByRole("status")).toHaveTextContent("Saved and running");
    expect(app.server.Files["a.ts"]).toBe("const one = 1;// two\n");
    await expect.element(save).toBeDisabled();
  });
});

describe("the Workflows page on a phone", () => {
  it("takes turns between the list and what's picked", async () => {
    const app = await mount(true);
    await app.show(true);
    await app.sendRuns(two);
    await page.getByRole("option", { name: /#2 Slow/ }).click();
    await expect.element(page.getByText("b: bug or intended?")).toBeVisible();
    expect(list()!.checkVisibility()).toBe(false);
    await page.getByRole("button", { name: "Back to the list" }).click();
    await expect.element(page.getByRole("option", { name: /#1 Crash/ })).toBeVisible();
    await expect.element(page.getByText("b: bug or intended?")).not.toBeVisible();
  });
});
