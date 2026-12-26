import { defineEffect, type Effect, implementation } from "treflex";

interface IDelayEffect extends Effect {
  $Type: "delay";
  Ms: number;
}

export const delayEffect = defineEffect<IDelayEffect, void>("delay");

export const delay = (ms: number) => delayEffect({ Ms: ms });

export const delayImpl = implementation(
  delayEffect,
  (effect, action) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, effect.Ms);
      action?.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    }),
);
