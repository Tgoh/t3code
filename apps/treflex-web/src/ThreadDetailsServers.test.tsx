import { render } from "@solidjs/web";
import { describe, expect, it, vi } from "vite-plus/test";

import { ServerRow } from "./ThreadDetailsServers";

const row = (onOpen: (() => void) | undefined) => {
  const host = document.body.appendChild(document.createElement("div"));
  const server = { port: 3000, url: "http://localhost:3000/", terminal: null } as never;
  const dispose = render(
    () => (
      <ServerRow
        server={server}
        onOpen={onOpen}
        onStop={undefined}
        stopping={false}
        busy={false}
        grows={false}
      />
    ),
    host,
  );
  return {
    /** Whether the link was left to the browser. */
    follows: (init: MouseEventInit = {}) =>
      host
        .querySelector("a")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })),
    [Symbol.dispose]: () => {
      dispose();
      host.remove();
    },
  };
};

describe("a server's link", () => {
  it("opens in the panel on a plain click, and in the person's browser on a modified one", () => {
    const onOpen = vi.fn();
    using shown = row(onOpen);
    for (const held of ["ctrlKey", "shiftKey", "metaKey"])
      expect(shown.follows({ [held]: true })).toBe(true);
    expect(onOpen).not.toHaveBeenCalled();
    expect(shown.follows()).toBe(false);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("stays an ordinary link where there's no browser panel to open it in", () => {
    using shown = row(undefined);
    expect(shown.follows()).toBe(true);
  });
});
