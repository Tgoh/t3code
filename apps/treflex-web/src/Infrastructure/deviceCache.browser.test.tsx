import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  allowCopies,
  dropCopy,
  keepCopy,
  keepOnlyCopiesOf,
  MAX_TEXT_LENGTH,
  readCopy,
  refuseCopies,
} from "./deviceCache";

const KEY = "env:thread";
const keep = (Text: string, Version = "1") =>
  keepCopy("thread", KEY, { Version, Sequence: 1, Text });
const read = (check: (value: unknown) => unknown = (value) => value, version = "1") =>
  readCopy("thread", KEY, version, check);

afterEach(async () => {
  vi.restoreAllMocks();
  await dropCopy("thread", KEY);
});

it("reads back what it kept, until it's dropped", async () => {
  const value = { text: "żółć ".repeat(40_000) };
  await keep(JSON.stringify(value));
  expect(await read()).toEqual(value);
  await dropCopy("thread", KEY);
  expect(await read()).toBe(null);
});

it("drops a copy from another version, one that isn't JSON and one the check refuses", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const refuse = () => {
    throw new Error("No.");
  };
  for (const [text, version, check] of [
    ["{}", "0", undefined],
    ["{", "1", undefined],
    ["{}", "1", refuse],
  ] as const) {
    await keep(text, version);
    expect(await read(check)).toBe(null);
    await dropCopy("thread", "another");
    expect(await read(undefined, version)).toBe(null);
  }
});

it("drops the older copy of a text too long to keep", async () => {
  await keep("{}");
  await keep(JSON.stringify("x".repeat(MAX_TEXT_LENGTH)));
  expect(await read()).toBe(null);
});

it("doesn't replace a later copy, unless it's from another version", async () => {
  const save = (Sequence: number, Version = "1") =>
    keepCopy("thread", KEY, { Version, Sequence, Text: String(Sequence) });
  await save(5);
  await save(4);
  expect(await read()).toBe(5);
  await save(3, "2");
  expect(await read(undefined, "2")).toBe(3);
});

it("clears other environments' copies, or all of them", async () => {
  await keep("1");
  await keepCopy("thread", "other:thread", { Version: "1", Sequence: 1, Text: "2" });
  await keepOnlyCopiesOf("env");
  expect(await read()).toBe(1);
  expect(await readCopy("thread", "other:thread", "1", (value) => value)).toBe(null);
  const saving = keep("3");
  await keepOnlyCopiesOf(null);
  await saving;
  expect(await read()).toBe(null);
});

it("keeps nothing once copies are refused, a save under way included, until they're allowed", async () => {
  await keep("1");
  const saving = keep("2");
  await refuseCopies();
  await saving;
  expect(await read()).toBe(null);
  await keep("3");
  expect(await read()).toBe(null);
  allowCopies();
  await keep("4");
  expect(await read()).toBe(4);
});

it("answers null when the device refuses to store or read", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  await keep("{}");
  expect(await read()).toBe(null);
});
