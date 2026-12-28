import { render } from "@solidjs/web";
import { Errored, flush, For } from "solid-js";
import { describe, expect, it, vi } from "vite-plus/test";

import { CommandOutput } from "./CommandOutput";
import { featureTree, setField } from "./testing/featureTree";

const output = (id: string, Text: string) => ({
  $Id: `Output/${id}`,
  Text,
  Truncated: false,
  Running: false,
  Error: null,
});

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
vi.mock("treflex-solid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("treflex-solid")>()),
  useResource: (read: () => unknown) => ({ value: read }),
}));
vi.mock("@t3tools/shared/terminalOutput", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@t3tools/shared/terminalOutput")>();
  return {
    ...actual,
    terminalOutputSpans: (...args: Parameters<typeof actual.terminalOutputSpans>) => {
      if (args[0].startsWith("bad")) throw new Error(`can't parse ${args[0]}`);
      return actual.terminalOutputSpans(...args);
    },
  };
});

describe("CommandOutput", () => {
  it("shows output that fails to parse as plain text in its own pre, leaving the rest up", async () => {
    const { runtime, Features } = featureTree({
      Session: {
        CommandOutputs: {
          a: output("a", "\u001b[31mred\u001b[0m"),
          b: output("b", "bad \u001b[31mraw"),
        },
      },
    });
    const onError = vi.fn();
    using logged = vi.spyOn(console, "error");
    const host = document.createElement("div");
    const dispose = render(
      () => (
        <Features>
          <Errored fallback="crashed">
            <p>header</p>
            <For each={["a", "b"]}>{(id) => <CommandOutput itemId={id} />}</For>
          </Errored>
        </Features>
      ),
      host,
      undefined,
      { onError },
    );
    const pres = () => [...host.querySelectorAll("pre")];
    expect(host.querySelector("p")?.textContent).toBe("header");
    expect(pres()[0]?.querySelector("span")?.textContent).toBe("red");
    expect(pres()[1]?.textContent).toBe("bad \u001b[31mraw");
    expect(pres()[1]?.childElementCount).toBe(0);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(logged).not.toHaveBeenCalled();

    const fallback = pres()[1];
    const failed = runtime.state.Session.CommandOutputs["b"]!;
    await runtime.dispatch(setField, failed, "Text", "fine \u001b[32mgreen");
    flush();
    expect(pres()[1]).toBe(fallback);
    expect(pres()[1]?.querySelector("span")?.textContent).toBe("green");
    dispose();
  });
});
