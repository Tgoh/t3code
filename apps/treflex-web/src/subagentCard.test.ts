import { describe, expect, it } from "vite-plus/test";

import { type ISubagentCardInput, subagentCard } from "./subagentCard";

const providers = [
  {
    instanceId: "claude",
    driver: "claudeAgent",
    models: [
      {
        slug: "claude-sonnet",
        name: "Claude Sonnet",
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              type: "select",
              role: "reasoning",
              label: "Effort",
              options: [{ id: "high", label: "High" }],
            },
            { id: "fastMode", type: "boolean", label: "Fast mode" },
          ],
        },
      },
      { slug: "claude-haiku", name: "Claude Haiku", capabilities: null },
    ],
  },
];

const project = (id: string) => ({ id, title: `Project ${id}`, workspaceRoot: `/code/${id}` });

function card(input: Partial<ISubagentCardInput>) {
  return subagentCard({
    providers,
    instanceId: "claude",
    model: "claude-sonnet",
    selection: undefined,
    parent: { projectId: "a", worktreePath: null } as never,
    child: undefined,
    projects: { a: project("a"), b: project("b") } as never,
    ...input,
  });
}

const selection = {
  instanceId: "claude",
  model: "claude-sonnet",
  options: [
    { id: "effort", value: "high" },
    { id: "fastMode", value: true },
  ],
} as never;

describe("subagentCard", () => {
  it("shows the effort and speed chosen for the model the task runs", () => {
    expect(card({ selection })).toMatchObject({
      Driver: "claudeAgent",
      Effort: "High",
      Speed: "fast",
    });
  });

  it("leaves out options chosen for a model the task moved off", () => {
    expect(card({ selection, model: "claude-haiku" })).toMatchObject({
      Effort: null,
      Speed: null,
    });
  });

  it("names the project and branch only where they differ from the parent's", () => {
    const child = { projectId: "a", worktreePath: null, branch: "main" };
    expect(card({ child: child as never }).Workspace).toEqual([]);
    expect(
      card({ child: { ...child, worktreePath: "/trees/x", branch: "feat/x" } as never }).Workspace,
    ).toEqual([{ Label: "Branch", Value: "feat/x", Branch: true }]);
    expect(card({ child: { ...child, projectId: "b" } as never }).Workspace).toEqual([
      { Label: "Project", Value: "Project b", Branch: false },
      { Label: "Branch", Value: "main", Branch: true },
    ]);
  });
});
