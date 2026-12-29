import { createTestRuntime, implementation, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { folderKey, getDefaultFolderSkills, type IFolderSkills, scanFolder } from "./folderSkills";
import { type IFolderCatalog, scanFolderEffect } from "./Infrastructure/folderCatalog";
import { clockNowEffect } from "./Infrastructure/preferences";
import { serverFailure } from "./Infrastructure/serverError";

const MINUTE = 60_000;
const target = (Cwd: string) => ({ EnvironmentId: "env-1", InstanceId: "claude", Cwd });
const catalog = (name: string, Pending = false): IFolderCatalog => ({
  Commands: [],
  Skills: [{ name, path: `/skills/${name}`, enabled: true }] as IFolderCatalog["Skills"],
  Pending,
});

function scanner(answer: (cwd: string) => IFolderCatalog | null | Promise<IFolderCatalog>) {
  const scanned: string[] = [];
  const clock = { Now: 0 };
  const runtime = createTestRuntime<IFolderSkills>(
    { $Id: "Skills", ...getDefaultFolderSkills() },
    {
      implementations: [
        implementation(scanFolderEffect, (effect: { Cwd: string }) => {
          scanned.push(effect.Cwd);
          return answer(effect.Cwd);
        }),
        implementation(clockNowEffect, () => clock.Now),
      ],
    },
  );
  return {
    clock,
    scanned,
    runtime,
    scan: (cwd: string, now: number) => {
      clock.Now = now;
      return runtime.dispatch(scanFolder, runtime.state, target(cwd));
    },
    names: () => runtime.state.Catalog?.Skills.map((skill) => skill.name),
  };
}

describe("a folder's skills", () => {
  it("scans once until the scan is five minutes old, and at once for another folder", async () => {
    const { scan, scanned, names, runtime } = scanner((cwd) => catalog(cwd));
    await scan("a", 0);
    await scan("a", 4 * MINUTE);
    expect(scanned).toEqual(["a"]);
    await scan("a", 5 * MINUTE);
    await scan("b", 5 * MINUTE);
    expect(scanned).toEqual(["a", "a", "b"]);
    expect(names()).toEqual(["b"]);
    expect(runtime.state.Key).toBe(folderKey(target("b")));
  });

  it("shows a partial scan and asks again after ten seconds", async () => {
    let pending = true;
    const { scan, scanned, names } = scanner(() => catalog("a", pending));
    await scan("a", 0);
    expect(names()).toEqual(["a"]);
    await scan("a", 9_000);
    expect(scanned).toHaveLength(1);
    pending = false;
    await scan("a", 10_000);
    await scan("a", 60_000);
    expect(scanned).toHaveLength(2);
  });

  it("stops asking after three failures, keeping what it had", async () => {
    let fails = false;
    const { scan, scanned, names } = scanner(() => {
      if (fails) throw serverFailure("gone");
      return catalog("a");
    });
    await scan("a", 0);
    fails = true;
    const start = 5 * MINUTE;
    for (const wait of [0, 10_000, 20_000, 30_000, 60_000]) await scan("a", start + wait);
    expect(scanned).toHaveLength(4);
    expect(names()).toEqual(["a"]);
  });

  it("counts the ten seconds from when a slow scan failed", async () => {
    const { scan, scanned, clock } = scanner(async () => {
      clock.Now += 11_000;
      throw serverFailure("gone");
    });
    await scan("a", 0);
    await scan("a", 20_999);
    expect(scanned).toHaveLength(1);
    await scan("a", 21_000);
    expect(scanned).toHaveLength(2);
  });

  it("drops the last folder's skills while another is being scanned", async () => {
    const { scan, names } = scanner((cwd) =>
      cwd === "a" ? catalog("a") : new Promise<IFolderCatalog>(() => {}),
    );
    await scan("a", 0);
    void scan("b", 1);
    await settled();
    expect(names()).toBeUndefined();
  });
});
