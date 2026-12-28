import { describe, expect, it } from "vite-plus/test";

import { TURN_OFFSET, turnStep } from "./turnSteps";

const messages = (...tops: number[]) => tops.map((Top) => ({ Top, Bottom: Top + 50 }));

describe("turnStep", () => {
  it("steps from the first message in view", () => {
    const held = messages(-900, 100, 400);
    expect(turnStep(held, 600, "previous")).toBe(0);
    expect(turnStep(held, 600, "next")).toBe(2);
  });

  it("steps from the last message above while a long reply fills the view", () => {
    const held = messages(-2000, -900, 1500);
    expect(turnStep(held, 600, "previous")).toBe(0);
    expect(turnStep(held, 600, "next")).toBe(2);
  });

  it("moves on from the message the last step landed on", () => {
    expect(turnStep(messages(TURN_OFFSET, 700), 600, "next")).toBe(1);
    expect(turnStep(messages(TURN_OFFSET - 50.4, 700, 900), 600, "next")).toBe(1);
  });

  it("asks for a message above the rendered ones, or past the last", () => {
    expect(turnStep(messages(100), 600, "previous")).toBe(-1);
    expect(turnStep(messages(-200), 600, "next")).toBe(1);
    expect(turnStep([], 600, "previous")).toBeLessThan(0);
  });
});
