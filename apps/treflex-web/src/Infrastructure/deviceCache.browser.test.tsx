import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  allowCopies,
  dropCopy,
  keepCopy,
  keepOnlyCopiesOf,
  MAX_COPIES,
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

describe("the limit on copies", () => {
  const NAME = "treflex:server-copies";
  const done = (target: IDBRequest | IDBTransaction, event: string) =>
    new Promise((resolve, reject) => {
      target.addEventListener(event, resolve);
      target.addEventListener("error", () => reject(target.error));
    });

  /** Replaces the database with one from before save times, holding `keys`. */
  async function undated(keys: string[]) {
    await done(indexedDB.deleteDatabase(NAME), "success");
    const opening = indexedDB.open(NAME, 1);
    opening.addEventListener("upgradeneeded", () => {
      for (const name of ["thread", "shell"]) opening.result.createObjectStore(name);
    });
    await done(opening, "success");
    const writing = opening.result.transaction("thread", "readwrite");
    for (const key of keys)
      writing.objectStore("thread").put({ Version: "0", Sequence: 1, Gzip: new Uint8Array() }, key);
    await done(writing, "complete");
    opening.result.close();
  }
  async function keys(): Promise<unknown[]> {
    const opening = indexedDB.open(NAME);
    await done(opening, "success");
    const reading = opening.result.transaction("thread").objectStore("thread").getAllKeys();
    await done(reading, "success");
    opening.result.close();
    return reading.result;
  }
  const save = (key: string, at: number) => {
    vi.setSystemTime(at);
    return keepCopy("thread", key, { Version: "1", Sequence: 1, Text: "1" });
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await keepOnlyCopiesOf(null);
  });

  it("drops copies without a save time first, then the ones saved longest ago", async () => {
    await undated(Array.from({ length: MAX_COPIES }, (_, index) => `old:${index}`));
    await save("env:b", 1_000);
    await save("env:a", 2_000);
    const held = await keys();
    expect(held).toHaveLength(MAX_COPIES);
    expect(held).toEqual(expect.arrayContaining(["env:a", "env:b"]));

    for (let index = 0; index < MAX_COPIES - 2; index++) await save(`env:n${index}`, 3_000 + index);
    expect(await keys()).toEqual(expect.arrayContaining(["env:a", "env:b"]));
    await save("env:b", 4_000);
    await save("env:c", 5_000);
    const last = await keys();
    expect(last).toHaveLength(MAX_COPIES);
    expect(last).toEqual(expect.arrayContaining(["env:b", "env:c"]));
    expect(last).not.toContain("env:a");
  });

  it("keeps the copy just saved after the clock has moved back", async () => {
    await undated([]);
    for (let index = 0; index < MAX_COPIES; index++) await save(`env:n${index}`, 3_000 + index);
    await save("env:late", 1_000);
    const held = await keys();
    expect(held).toHaveLength(MAX_COPIES);
    expect(held).toContain("env:late");
    expect(held).not.toContain("env:n0");
  });
});

it("answers null when the device refuses to store or read", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  await keep("{}");
  expect(await read()).toBe(null);
});
