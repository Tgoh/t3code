import { describe, expect, it } from "vite-plus/test";

import type { IPreferences } from "./Infrastructure/preferences";
import type { IWireThreadShell } from "./Infrastructure/wire";
import { type ISidebarInput, layoutSidebar } from "./sidebarLayout";
import { storedPreferences } from "./testing/server";
import {
  groupDrop,
  groupedRows,
  type IThreadGroup,
  joinableGroups,
  pinTargets,
} from "./threadGroups";

const group = (id: string, extra: object = {}) => ({ id, name: id.toUpperCase(), ...extra });

const row = (id: string, minute: number, extra: object = {}) => {
  const at = `2026-12-25T00:${String(minute).padStart(2, "0")}:00.000Z`;
  return {
    id,
    projectId: "p",
    createdAt: at,
    updatedAt: at,
    title: id,
    status: "idle",
    archivedAt: null,
    settledOverride: null,
    latestRunId: null,
    activeProviderThreadId: null,
    pendingRuntimeRequest: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    ...extra,
  } as unknown as IWireThreadShell;
};

const layout = (
  threads: IWireThreadShell[],
  preferences: Partial<IPreferences> = {},
  input: Partial<ISidebarInput> = {},
) =>
  layoutSidebar({
    Threads: threads,
    Projects: {
      p: { id: "p", title: "P", workspaceRoot: "/p" },
      q: { id: "q", title: "Q", workspaceRoot: "/q" },
    } as never,
    SelectedId: null,
    Now: Date.parse("2026-12-26T00:00:00.000Z"),
    Subagents: {},
    Preferences: { ...storedPreferences, GroupByProject: false, ...preferences },
    ProjectSort: "manual",
    Inbox: null,
    Held: null,
    Shelves: {
      WorkingOpen: true,
      SnoozedOpen: true,
      SettledOpen: true,
      SettledShown: 25,
      SettledFailed: false,
    },
    Older: null,
    Grouped: true,
    Boring: false,
    ...input,
  });

const drawn = (threads: IWireThreadShell[], held: ReturnType<typeof layout>) =>
  groupedRows(threads, held.Groups).map((item) => (typeof item === "string" ? item : item.id));

describe("the sidebar's thread groups", () => {
  const threads = [
    row("lone", 9),
    row("a1", 5, { group: group("a") }),
    row("a2", 2, { group: group("a", { icon: { kind: "lucide", name: "bug", color: "red" } }) }),
    row("b1", 3, { group: group("b") }),
    row("b2", 1, { group: group("b"), pinnedAt: "2026-12-25T00:00:00.000Z", pinOrderKey: "a0" }),
  ];

  it("list each group's threads together, and all of a group with a pinned thread in Pinned", () => {
    const held = layout(threads);
    expect(drawn(held.Sections.Pinned, held)).toEqual(["pinned:b", "b2", "b1"]);
    expect(drawn(held.Sections.Active, held)).toEqual(["active:a", "a1", "a2", "lone"]);
    expect(held.Groups?.Headings["active:a"]?.Group.icon).toMatchObject({ name: "bug" });
  });

  it("hide a collapsed group's rows but the open one, and leave them out of next and previous", () => {
    const held = layout(threads, { ToggledGroups: ["a"] }, { SelectedId: "a2" });
    expect(drawn(held.Sections.Active, held)).toEqual(["active:a", "a2", "lone"]);
    expect(held.Groups?.Rows["a2"]).toMatchObject({ Last: true, Hidden: false });
    expect(held.Order).toEqual(["b2", "b1", "a2", "lone"]);
  });

  it("start folded in Settled, where a page of them counts as a part", () => {
    const settled = [1, 2, 3].map((at) =>
      row(`s${at}`, at, {
        group: group("a"),
        settledOverride: "settled",
        settledAt: "2026-12-25T00:00:00.000Z",
      }),
    );
    const held = layout(
      settled,
      {},
      {
        Shelves: {
          WorkingOpen: true,
          SnoozedOpen: true,
          SettledOpen: true,
          SettledShown: 2,
          SettledFailed: false,
        },
      },
    );
    expect(drawn(held.Settled.Rows, held)).toEqual(["settled:a"]);
    expect(held.Groups?.Headings["settled:a"]).toMatchObject({ Partial: true, Collapsed: true });
  });

  it("have a heading in each project's folder that holds some of theirs", () => {
    const held = layout([...threads, row("a3", 4, { group: group("a"), projectId: "q" })], {
      GroupByProject: true,
    });
    const rows = held.Folders.map((folder) => drawn(folder.Threads, held));
    expect(rows).toContainEqual(["folder:p:b", "b2", "b1", "lone", "folder:p:a", "a1", "a2"]);
    expect(rows).toContainEqual(["folder:q:a", "a3"]);
  });

  it("act on the whole group from any project's folder, a closed one's threads included", () => {
    const elsewhere = row("b3", 4, { group: group("b"), projectId: "q" });
    const held = layout([...threads, elsewhere], { GroupByProject: true, ClosedFolders: ["p"] });
    const heading = held.Groups!.Headings["folder:q:b"]!;
    expect(heading.Members.map(({ id }) => id)).toEqual(["b3"]);
    expect(heading.Whole.map(({ id }) => id).toSorted()).toEqual(["b1", "b2", "b3"]);
    expect(heading.Section).toBe("pinned");
    expect(pinTargets(heading, [...threads, elsewhere]).map(({ id }) => id)).toEqual(["b2"]);
  });

  it("have no heading in the boring sidebar's folders, and keep Pinned's", () => {
    const held = layout(threads, {}, { Boring: true });
    expect(drawn(held.Sections.Pinned, held)).toEqual(["pinned:b", "b2", "b1"]);
    expect(held.Folders.map((folder) => drawn(folder.Threads, held))).toEqual([
      ["lone", "a1", "a2"],
    ]);
    expect(held.Order).toEqual(["b2", "b1", "lone", "a1", "a2"]);
  });

  it("leave the list as it is while off", () => {
    const held = layout(threads, {}, { Grouped: false });
    expect(held.Groups).toBeNull();
    expect(groupedRows(held.Sections.Active, held.Groups)).toBe(held.Sections.Active);
  });
});

it("a menu offers the groups that don't hold every thread, but none that has settled", () => {
  const a = row("a", 1, { group: group("a") });
  const b = row("b", 1, { group: group("b") });
  const done = row("c", 1, { group: group("c"), settledOverride: "settled" });
  const offered = (...threads: IWireThreadShell[]) =>
    joinableGroups(threads, [a, b, done]).map((held: IThreadGroup) => held.id);
  expect(offered(a)).toEqual(["b"]);
  expect(offered(a, b)).toEqual(["a", "b"]);
});

it("a drop joins the group it lands on, and leaves one only over a thread that has none", () => {
  const a = row("a", 1, { group: group("a") });
  const a2 = row("a2", 1, { group: group("a") });
  const lone = row("lone", 1);
  const parked = row("parked", 1, { group: group("a") });
  const drop = (threads: IWireThreadShell[], target: IWireThreadShell) =>
    groupDrop(threads, target, (thread) => thread === parked);
  expect(drop([lone], a)?.Group).toMatchObject({ id: "a" });
  expect(drop([a], lone)).toEqual({ Group: null });
  expect(drop([a], a2)).toBeNull();
  expect(drop([lone], row("other", 1))).toBeNull();
  expect(drop([lone], parked)).toBeNull();
  expect(drop([parked], lone)).toBeNull();
});
