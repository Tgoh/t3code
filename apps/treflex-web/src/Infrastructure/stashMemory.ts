import { defineEffect, type Effect, implementation, type ResourceImplementation } from "treflex";

import type { IContextRecord } from "../contextRecords";
import type { IReplyRecord } from "../reply";
import type { IStoredAttachment } from "./draftMemory";

/** A message set aside, newest first in the stash every thread on this device shares. */
export interface IStashEntry {
  Id: string;
  CreatedAt: string;
  Text: string;
  /** What the chips in `Text` stand for. */
  Contexts?: IContextRecord[];
  ReplyTo?: IReplyRecord;
  /** The server its uploaded files are on. */
  EnvironmentId: string;
  Files: IStoredAttachment[];
  /** Images left out because the stash has no room for them. */
  Oversized: string[];
  Unreadable: string[];
}

export const MAX_STASH_ENTRIES = 100;

interface IStoredStashEffect extends Effect {
  $Type: "storedStash";
}

interface IAddToStashEffect extends Effect {
  $Type: "addToStash";
  Entry: IStashEntry;
}

interface ITakeFromStashEffect extends Effect {
  $Type: "takeFromStash";
  Id: string;
}

declare module "treflex" {
  interface ResourceTypeRegistry {
    stashChanges: { params: {}; message: { Entries: IStashEntry[] } };
  }
}

export const storedStashEffect = defineEffect<IStoredStashEffect, IStashEntry[]>("storedStash", {
  settles: "sync",
});
export const addToStashEffect = defineEffect<IAddToStashEffect, "kept" | "full" | "rejected">(
  "addToStash",
  { settles: "sync" },
);
/** Answers the entry it removed, or null when another tab took it first. */
export const takeFromStashEffect = defineEffect<ITakeFromStashEffect, IStashEntry | null>(
  "takeFromStash",
  { settles: "sync" },
);

const KEY = "treflex-web:stash";

export function readStash(): IStashEntry[] {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(held) ? (held as IStashEntry[]) : [];
  } catch {
    return [];
  }
}

function writeStash(entries: IStashEntry[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

export const storedStashImpl = implementation(storedStashEffect, readStash);

export const addToStashImpl = implementation(addToStashEffect, ({ Entry }) => {
  const entries = readStash();
  if (entries.length >= MAX_STASH_ENTRIES) return "full";
  return writeStash([Entry, ...entries]) ? "kept" : "rejected";
});

export const takeFromStashImpl = implementation(takeFromStashEffect, ({ Id }) => {
  const entries = readStash();
  const taken = entries.find((entry) => entry.Id === Id);
  if (taken === undefined) return null;
  writeStash(entries.filter((entry) => entry !== taken));
  return taken;
});

/** Reports the stash after another tab changes it. */
export const stashChanges: ResourceImplementation<"stashChanges"> = (_params, r) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) void r.emit({ Entries: readStash() });
  };
  window.addEventListener("storage", onStorage);
  r.signal.addEventListener("abort", () => window.removeEventListener("storage", onStorage));
};
