import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { IWireTurnItem } from "./Infrastructure/wire";
import { ItemRequestRow } from "./ItemRequestViews";

const request = {
  state: { id: "item-1", $Id: "entity-1" },
  answerSecret: vi.fn(async () => true),
  answerLink: vi.fn(async () => true),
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

vi.mock("treflex-solid", async (original) => ({
  ...(await original<typeof import("treflex-solid")>()),
  useInFlight: () => () => false,
}));
vi.mock("./ComposerMenus", () => ({ RUNTIME_MODE_CONFIG: {} }));
vi.mock("./OpenThread", () => ({ default: { use: () => thread } }));
vi.mock("./ItemRequest", () => ({
  default: {
    provider: (component: (props: object) => unknown) => (props: object) => component(props),
    use: () => request,
  },
  answerSecret: () => {},
  answerLink: () => {},
}));

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
});

function show(item: Record<string, unknown>) {
  const host = document.createElement("div");
  document.body.append(host);
  dispose = render(
    () => <ItemRequestRow id="item-1" item={{ id: "item-1", ...item } as IWireTurnItem} />,
    host,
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
