import { render } from "@solidjs/web";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { flush } from "solid-js";
import { implementation, settled } from "treflex";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { saveSecretSettingsEffect } from "./Infrastructure/settings";
import { featureTree } from "./testing/featureTree";
import { UsagePricesDialog } from "./UsagePrices";

Element.prototype.getAnimations = () => [];
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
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

const PRICE = { inputCostPerMillionTokens: 2, outputCostPerMillionTokens: 8 };

function mount(
  options: { model?: string; refusal?: string | null; readOnly?: boolean; aliases?: boolean } = {},
) {
  const saves: unknown[] = [];
  const answer = { refusal: options.refusal ?? null };
  const { Features } = featureTree(
    {
      Environment: {
        ...(options.readOnly === true
          ? { Session: { authenticated: true, permissions: [AuthOrchestrationReadScope] } }
          : {}),
        Replica: {
          $Id: "Tree/Replica",
          Shell: { $Id: "Tree/Shell", Threads: {}, Projects: {} },
          Config: {
            environment: { capabilities: { usageModelAliases: options.aliases ?? true } },
            settings: { usagePriceOverrides: { saved: PRICE }, usageModelAliases: {} },
          },
        },
      },
    },
    {
      implementations: [
        implementation(saveSecretSettingsEffect, (effect) => {
          saves.push(effect.Patch);
          return answer.refusal;
        }),
      ],
    },
  );
  const onClose = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(
    () => (
      <Features>
        <UsagePricesDialog
          usedModels={["fresh", "saved"]}
          model={options.model ?? null}
          onClose={onClose}
        />
      </Features>
    ),
    host,
  );
  onTestFinished(() => {
    dispose();
    host.remove();
  });
  flush();
  const labelled = <T extends HTMLElement>(label: string) =>
    document.querySelector<T>(`[aria-label="${label}"]`);
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === text);
  return {
    saves,
    answer,
    field: (label: string) => labelled<HTMLInputElement>(label),
    type: (label: string, value: string) => {
      const input = labelled<HTMLInputElement>(label)!;
      input.value = value;
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      flush();
    },
    press: (label: string) => {
      labelled<HTMLButtonElement>(label)!.click();
      flush();
    },
    canSave: () => button("Save changes")?.disabled === false,
    save: async () => {
      button("Save changes")!.click();
      await settled();
      flush();
    },
    status: () => document.querySelector("dialog [role=status]")?.textContent,
    alerts: () =>
      [...document.querySelectorAll("dialog [role=alert]")].map((entry) => entry.textContent),
  };
}

describe("the custom model prices", () => {
  it("opens on a row for an unpriced model, and saves only that model's price", async () => {
    const at = mount({ model: "fresh" });
    expect(at.field("New model ID")?.value).toBe("fresh");
    expect([at.canSave(), at.alerts()]).toEqual([false, []]);
    at.type("Input price for fresh", "1.5");
    expect(at.canSave()).toBe(false);
    at.type("Output price for fresh", "6");
    expect(at.canSave()).toBe(true);
    await at.save();
    expect(at.saves).toEqual([
      {
        usagePriceOverrides: {
          fresh: { inputCostPerMillionTokens: 1.5, outputCostPerMillionTokens: 6 },
        },
      },
    ]);
    expect(at.status()).toBe("Saved");
  });

  it("adds no second row for a model that has a price", () => {
    const at = mount({ model: "saved" });
    expect(at.field("New model ID")).toBeNull();
    at.press("Add model price");
    at.type("New model ID", "saved");
    expect(at.alerts()).toEqual(["This model already has a row. Edit its prices there."]);
    expect(at.canSave()).toBe(false);
  });

  it("clears a reset model's price", async () => {
    const at = mount();
    at.press("Reset to automatic: saved");
    await at.save();
    expect(at.saves).toEqual([{ usagePriceOverrides: { saved: null } }]);
  });

  it("keeps what was typed when the server refuses it", async () => {
    const at = mount({ refusal: "The settings file is read-only." });
    at.type("Input price for saved", "3");
    await at.save();
    expect(at.status()).toBe("Not saved · The settings file is read-only.");
    expect(at.field("Input price for saved")?.value).toBe("3");
    at.answer.refusal = null;
    await at.save();
    expect(at.saves).toHaveLength(2);
    expect(at.status()).toBe("Saved");
  });

  it("maps a model to another", async () => {
    const at = mount();
    at.press("Add model price");
    at.type("New model ID", "fresh");
    at.type("Map fresh to model", "saved");
    await at.save();
    expect(at.saves).toEqual([{ usageModelAliases: { fresh: "saved" } }]);
  });

  it("sends no mapping to a server that can't hold one", async () => {
    const at = mount({ model: "fresh", aliases: false });
    at.type("Map fresh to model", "saved");
    await at.save();
    expect([at.saves, at.status()]).toEqual([[], "Update server to map models"]);
  });

  it("locks every field for a connection that can't change settings", () => {
    const at = mount({ readOnly: true });
    expect(at.field("Input price for saved")?.disabled).toBe(true);
    expect(at.field("Add model price")?.disabled).toBe(true);
  });
});
