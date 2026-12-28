import type { DiscoveredLocalServer } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { reachableUrl, serverUrl, threadServers } from "./LocalServers";

const server = (port: number, owner: object) =>
  ({ port, terminal: null, agent: null, ...owner }) as unknown as DiscoveredLocalServer;

describe("threadServers", () => {
  it("keeps the servers the thread's terminals or its agent started", () => {
    const servers = [
      server(3000, { terminal: { threadId: "thread-1" } }),
      server(3001, { agent: { threadId: "thread-1" } }),
      server(3002, { terminal: { threadId: "thread-2" } }),
      server(3003, {}),
    ];
    expect(threadServers(servers, "thread-1").map((held) => held.port)).toEqual([3000, 3001]);
  });
});

describe("serverUrl", () => {
  it("reaches the machine's loopback by the private address the page came from", () => {
    expect(serverUrl("http://localhost:3000/", "192.168.1.5")).toBe("http://192.168.1.5:3000/");
    expect(serverUrl("http://0.0.0.0:3000/", "192.168.1.5")).toBe("http://192.168.1.5:3000/");
  });

  it("leaves it alone on the machine itself, from a public host, or for another host", () => {
    expect(serverUrl("http://localhost:3000/", "127.0.0.1")).toBe("http://localhost:3000/");
    expect(serverUrl("http://localhost:3000/", "app.example.com")).toBe("http://localhost:3000/");
    expect(serverUrl("http://10.0.0.9:3000/", "192.168.1.5")).toBe("http://10.0.0.9:3000/");
  });

  it("can't be reached on the machine's loopback from a public host", () => {
    expect(reachableUrl("http://localhost:3000/", "app.example.com")).toBeNull();
    expect(reachableUrl("https://example.com/", "app.example.com")).toBe("https://example.com/");
    expect(reachableUrl("http://0.0.0.0:3000/", "127.0.0.1")).toBe("http://localhost:3000/");
  });
});
