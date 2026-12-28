import { thread } from "./threadFixture";

Element.prototype.getAnimations ??= () => [];
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as never;

export const ISSUE_REFERENCE = {
  ProjectId: thread().projectId as string,
  Tracker: "github",
  Host: "github.com",
  Scope: "acme/app",
  Key: "7",
};

const AT = "2026-01-01T00:00:00.000Z";
const OPEN = { name: "Open", category: "open" };

export const ISSUE_DETAIL = {
  projectId: ISSUE_REFERENCE.ProjectId,
  tracker: "github",
  host: "github.com",
  scope: "acme/app",
  key: "7",
  displayKey: "#7",
  title: "Broken",
  body: "It breaks.",
  url: "https://github.com/acme/app/issues/7",
  state: OPEN,
  states: [OPEN, { name: "Closed", category: "completed" }],
  author: { login: "sam", avatarUrl: null },
  createdAt: AT,
  updatedAt: AT,
  closedAt: null,
  labels: [],
  assignees: [],
  linkedPullRequests: [],
  events: [],
  comments: [],
  commentCount: 0,
  commentsCursor: null,
  writable: true,
  capabilities: {
    create: true,
    edit: true,
    comment: true,
    labels: true,
    assignees: true,
    reactions: true,
    templates: true,
    linkedPullRequests: true,
    events: true,
    search: true,
  },
  viewerPermissions: { setState: true, comment: true, edit: true, labels: true, assignees: true },
};
