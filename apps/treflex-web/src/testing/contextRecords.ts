import type { IContextRecord } from "../contextRecords";

const ELEMENT = {
  pageUrl: "https://example.test/pay",
  pageTitle: "Checkout",
  tagName: "button",
  selector: "button.pay",
  htmlPreview: '<button class="pay">Pay</button>',
  componentName: "Pay",
  source: { functionName: "Pay", fileName: "src/Pay.tsx", lineNumber: 12, columnNumber: 3 },
  styles: "color: red;",
};

const record = (fields: { kind: string; contextId: string; label: string }) =>
  ({ version: 1, ...fields }) as unknown as IContextRecord;

/** One record of each kind a message can carry, comments and files aside. */
export const RECORDS = {
  terminal: record({
    kind: "terminal",
    contextId: "terminal_1",
    label: "Terminal 1 lines 3-4",
    terminalId: "term-1",
    terminalLabel: "Terminal 1",
    lineStart: 3,
    lineEnd: 4,
    text: "npm test\n2 failed",
  } as never),
  element: record({
    kind: "element",
    contextId: "element_1",
    label: "button.pay",
    ...ELEMENT,
  } as never),
  annotation: record({
    kind: "preview-annotation",
    contextId: "preview-annotation_1",
    label: "Checkout",
    annotationId: "1",
    pageUrl: ELEMENT.pageUrl,
    pageTitle: ELEMENT.pageTitle,
    comment: "Make this bigger",
    targetSummary: "1 selected element",
    styleChanges: ["font-size: 12px → 16px"],
    elements: [ELEMENT],
    screenshotContextId: "image_shot",
  } as never),
  pullRequest: record({
    kind: "review-comment",
    contextId: "review-comment_pr",
    label: "#42",
    sectionId: "pull-request:42",
    sectionTitle: "Pull request",
    filePath: "PR #42",
    startIndex: 0,
    endIndex: 0,
    rangeLabel: "summary",
    text: "",
    diff: "",
    pullRequest: {
      number: 42,
      title: "Fix the pay button",
      url: "https://github.com/acme/shop/pull/42",
      state: "merged",
      isDraft: false,
      baseBranch: "main",
      headBranch: "fix/pay",
    },
  } as never),
  mention: record({
    kind: "mention",
    contextId: "mention_1",
    label: "Pay.tsx",
    path: "src/Pay.tsx",
  } as never),
  skill: record({ kind: "skill", contextId: "skill_1", label: "Deploy", name: "deploy" } as never),
  thread: record({
    kind: "thread",
    contextId: "thread_1",
    label: "Old title",
    environmentId: "env-far",
    threadId: "t-far",
    title: "Far thread",
  } as never),
  machine: record({
    kind: "environment",
    contextId: "environment_1",
    label: "Build box",
    environmentId: "env-far",
  } as never),
  response: record({
    kind: "response",
    contextId: "response_1",
    label: "The tests pass",
    itemId: "item-1",
    citation: {
      version: 1,
      environmentId: "env-1",
      threadId: "t-1",
      messageId: "m-0",
      text: "The tests pass now.\nI ran them twice.",
      start: 0,
      end: 37,
      prefix: "",
      suffix: "",
    },
    subagents: [{ threadId: "sub-1", title: "Test runner" }],
  } as never),
};
