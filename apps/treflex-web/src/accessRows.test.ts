import type { EnvironmentCloudLinkStateResult } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  elapsedDuration,
  expiresIn,
  isTunnelActive,
  localMcpUrl,
  pairingUrl,
  togglePairingScope,
  tunnelMcpUrl,
} from "./accessRows";

const link = (more: Partial<EnvironmentCloudLinkStateResult>) =>
  ({ linked: true, ...more }) as EnvironmentCloudLinkStateResult;

describe("pairing permissions", () => {
  it("never leaves running commands without viewing terminals", () => {
    expect(togglePairingScope([], "terminal:operate", true)).toEqual([
      "terminal:operate",
      "terminal:read",
    ]);
    expect(
      togglePairingScope(
        ["terminal:operate", "terminal:read", "filesystem:read"],
        "terminal:read",
        false,
      ),
    ).toEqual(["filesystem:read"]);
  });
});

describe("the pairing URL", () => {
  it("carries the code after the hash, where no server sees it", () => {
    const url = new URL(pairingUrl("made-up", "https://pc.example.test/thread/1?settings=access")!);
    expect(url.origin + url.pathname + url.search).toBe("https://pc.example.test/pair");
    expect(url.hash).toContain("made-up");
  });

  it.each([
    "http://localhost:5749/",
    "http://127.0.0.1:5749/",
    "http://t3.localhost:5749/",
    "http://0.0.0.0:5749/",
    "http://[::1]:5749/",
    "http://[::ffff:127.0.0.1]:5749/",
    "http://[::ffff:0.0.0.0]:5749/",
  ])("has none at %s, which means the scanning device there", (href) => {
    expect(pairingUrl("made-up", href)).toBeNull();
  });
});

describe("the MCP URL", () => {
  it("is offered only where an agent could sign in", () => {
    expect(localMcpUrl("https://pc.example.test/?settings=access")).toBe(
      "https://pc.example.test/mcp",
    );
    expect(localMcpUrl("http://localhost:5749/")).toBe("http://localhost:5749/mcp");
    expect(localMcpUrl("http://192.168.1.5:5749/")).toBeNull();
  });

  it("takes only a plain DNS name from the tunnel", () => {
    expect(tunnelMcpUrl(link({ tunnelHostname: "a.example.test" }))).toBe(
      "https://a.example.test/mcp",
    );
    expect(tunnelMcpUrl(link({ tunnelHostname: "a.example.test$(x)" }))).toBeNull();
    expect(tunnelMcpUrl(null)).toBeNull();
  });
});

describe("the T3 Connect tunnel", () => {
  it("is off once the link is revoked, and follows the link on an older server", () => {
    expect(isTunnelActive(link({ managedTunnelActive: true, linkRevoked: true }))).toBe(false);
    expect(isTunnelActive(link({ managedTunnelActive: false }))).toBe(false);
    expect(isTunnelActive(link({}))).toBe(true);
  });
});

describe("times", () => {
  const now = Date.parse("2026-01-02T00:00:00.000Z");
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();

  it("counts down to a link's expiry", () => {
    expect(expiresIn(at(-1), now)).toBe("Expired");
    expect(expiresIn(at(3), now)).toBe("Expires in a moment");
    expect(expiresIn(at(290), now)).toBe("Expires in 4m 50s");
    expect(expiresIn(at(90_000), now)).toBe("Expires in 1d 1h");
  });

  it("says how long a client has been connected", () => {
    expect(elapsedDuration(at(-2), now)).toBe("just now");
    expect(elapsedDuration(at(-59), now)).toBe("59s");
    expect(elapsedDuration(at(-7200), now)).toBe("2h");
    expect(elapsedDuration(at(-200_000), now)).toBe("2d");
  });
});
