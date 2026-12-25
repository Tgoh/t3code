import { MCP_APP_DOCUMENT_MESSAGE, MCP_APP_DOCUMENT_TIMEOUT_MS } from "@t3tools/shared/mcpApp";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { attachMcpAppDocumentLink } from "./mcpAppDocumentLink";

const PROOF = "document-proof";

const fakePort = () => ({
  onmessage: null as ((event: MessageEvent) => void) | null,
  postMessage: vi.fn(),
  close: vi.fn(),
});

// jsdom has no MessagePort to transfer, so the event carries a stand-in.
const fromFrame = (frame: HTMLIFrameElement, data: unknown, ports: unknown[] = []) => {
  const event = new MessageEvent("message", { data });
  Object.defineProperty(event, "source", { value: frame.contentWindow });
  Object.defineProperty(event, "ports", { value: ports });
  window.dispatchEvent(event);
};

const mountFrame = () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  return frame;
};

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("attachMcpAppDocumentLink", () => {
  it("stops a document whose proof is not the signed one", () => {
    const frame = mountFrame();
    const port = fakePort();
    const stop = vi.fn();
    const deliver = vi.fn();
    attachMcpAppDocumentLink(frame, PROOF, deliver, stop);
    fromFrame(frame, { t3: MCP_APP_DOCUMENT_MESSAGE, proof: "other" }, [port]);
    expect(stop).toHaveBeenCalledExactlyOnceWith("missing");
    expect(port.close).toHaveBeenCalledOnce();
    expect(deliver).not.toHaveBeenCalled();
  });

  it("delivers a message only once the signed document confirms it", () => {
    const frame = mountFrame();
    const port = fakePort();
    const deliver = vi.fn();
    const link = attachMcpAppDocumentLink(frame, PROOF, deliver, vi.fn());
    fromFrame(frame, { t3: MCP_APP_DOCUMENT_MESSAGE, proof: PROOF }, [port]);
    fromFrame(frame, { jsonrpc: "2.0", method: "ui/initialize" });
    expect(deliver).not.toHaveBeenCalled();
    expect(port.postMessage).toHaveBeenCalledWith({ alive: 0 });
    port.onmessage?.(new MessageEvent("message", { data: { alive: 0 } }));
    expect(deliver).toHaveBeenCalledExactlyOnceWith({ jsonrpc: "2.0", method: "ui/initialize" });
    link.post({ id: 1 });
    expect(port.postMessage).toHaveBeenLastCalledWith({
      message: { id: 1 },
      origin: window.location.origin,
    });
  });

  it("stops a frame that loads a second page", () => {
    const frame = mountFrame();
    const stop = vi.fn();
    attachMcpAppDocumentLink(frame, PROOF, vi.fn(), stop);
    fromFrame(frame, { t3: MCP_APP_DOCUMENT_MESSAGE, proof: PROOF }, [fakePort()]);
    frame.dispatchEvent(new Event("load"));
    frame.dispatchEvent(new Event("load"));
    expect(stop).toHaveBeenCalledExactlyOnceWith("navigated");
  });

  it("stops a loaded frame that never sends its proof", () => {
    vi.useFakeTimers();
    const frame = mountFrame();
    const stop = vi.fn();
    attachMcpAppDocumentLink(frame, PROOF, vi.fn(), stop);
    frame.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(MCP_APP_DOCUMENT_TIMEOUT_MS);
    expect(stop).toHaveBeenCalledExactlyOnceWith("missing");
  });
});
