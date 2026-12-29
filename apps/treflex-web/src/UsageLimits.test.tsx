import { render } from "@solidjs/web";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { flush } from "solid-js";
import { implementation, settled } from "treflex";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { provideMinute } from "./Infrastructure/clock";
import { serverFailure } from "./Infrastructure/serverError";
import { consumeResetCreditEffect } from "./Infrastructure/settings";
import type { ILimitSources } from "./limits";
import { featureTree } from "./testing/featureTree";
import { UsageLimits } from "./UsageLimits";

Element.prototype.getAnimations = () => [];
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.show ??= HTMLDialogElement.prototype.showModal;
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));

const NOW = Date.parse("2026-12-28T09:00:00.000Z");
const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(NOW + hours * HOUR).toISOString();
beforeEach(() => void vi.setSystemTime(NOW));
afterEach(() => void vi.useRealTimers());

const account = (email: string, usedPercent: number, resetCredits?: object) => ({
  id: `${email}.json`,
  driver: "codex",
  email,
  plan: "Pro",
  usageLimits: {
    checkedAt: inHours(0),
    windows: [
      {
        id: "primary",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: inHours(2),
      },
    ],
    ...(resetCredits === undefined ? {} : { resetCredits }),
  },
});

const hub = (...accounts: object[]): ILimitSources => ({
  providers: [],
  usageLimitSources: [{ id: "hub", label: "Office hub", kind: "cliProxyApi", accounts }],
});

const EMAILS = ["ana@example.com", "ben@example.com"] as const;
const CREDIT = { availableCount: 1, nextCreditId: "credit-1" };

function mount(
  config: ILimitSources,
  options: { readOnly?: boolean; redeem?: () => unknown } = {},
) {
  const redeemed: unknown[] = [];
  const { runtime, Features } = featureTree(
    {
      Environment:
        options.readOnly === true
          ? { Session: { authenticated: true, permissions: [AuthOrchestrationReadScope] } }
          : {},
    },
    {
      implementations: [
        implementation(consumeResetCreditEffect, (effect) => {
          redeemed.push(effect.Input);
          return (options.redeem?.() ?? { outcome: "reset" }) as never;
        }),
      ],
    },
  );
  provideMinute(runtime);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <Features>
        <UsageLimits config={config} />
      </Features>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find(
      (held) => held.getAttribute("aria-label")?.startsWith(label) || held.textContent === label,
    );
  const press = (label: string) => {
    const held = button(label);
    if (held === undefined) throw new Error(`No button "${label}"`);
    held.click();
    flush();
  };
  const details = () => document.querySelector<HTMLElement>('[role="dialog"]');
  return { host, redeemed, button, press, details };
}

describe("a provider's pooled limits", () => {
  it("shows one section with the accounts' shares averaged, and names no account in full", () => {
    const { host } = mount(hub(account(EMAILS[0], 20), account(EMAILS[1], 60)));
    expect([...host.querySelectorAll("h2")].map((held) => held.textContent)).toEqual(["Codex"]);
    expect(host.textContent).toContain("60%left");
    expect(host.innerHTML).not.toContain("@example.com");
  });

  it("hides an account's email until it's pressed", () => {
    const { press, details } = mount(hub(account(EMAILS[0], 20), account(EMAILS[1], 60)));
    press("AE: 80% left");
    expect(details()?.textContent).toContain("Office hub");
    expect(details()?.textContent).not.toContain(EMAILS[0]);
    press("Toggle account email visibility");
    expect(details()?.textContent).toContain(EMAILS[0]);
  });
});

describe("using a reset credit", () => {
  const spend = (at: ReturnType<typeof mount>) => {
    at.press("AE: 10% left");
    at.press("Use reset");
  };

  it("asks first, then says what came of it", async () => {
    const at = mount(hub(account(EMAILS[0], 90, CREDIT)));
    spend(at);
    expect(at.redeemed).toEqual([]);
    at.press("Use credit");
    await settled();
    flush();
    expect(at.redeemed).toEqual([
      { sourceId: "hub", accountId: `${EMAILS[0]}.json`, creditId: "credit-1" },
    ]);
    expect(at.host.querySelector('[role="status"]')?.textContent).toContain("Reset applied");
  });

  it("spends nothing when cancelled", async () => {
    const at = mount(hub(account(EMAILS[0], 90, CREDIT)));
    spend(at);
    at.press("Cancel");
    await settled();
    expect(at.redeemed).toEqual([]);
  });

  it("shows the server's refusal", async () => {
    const at = mount(hub(account(EMAILS[0], 90, CREDIT)), {
      redeem: () => {
        throw serverFailure("The hub refused the credit.");
      },
    });
    spend(at);
    at.press("Use credit");
    await settled();
    flush();
    expect(at.host.querySelector('[role="status"]')?.textContent).toContain(
      "The hub refused the credit.",
    );
  });

  it("is locked for a connection that can't manage providers", () => {
    const at = mount(hub(account(EMAILS[0], 90, CREDIT)), { readOnly: true });
    at.press("AE: 10% left");
    expect(at.button("Use reset")?.disabled).toBe(true);
  });
});
