import { beforeAll } from "vite-plus/test";

import { acquireDiffWorkers } from "../diffWorkers";

/**
 * Starts the code views' workers before the first test. The first view drawn waits for all of them,
 * which on a busy PC outlasts a test's waits.
 */
export function startDiffWorkers(scheme: Parameters<typeof acquireDiffWorkers>[0]) {
  beforeAll(async () => {
    const { pool, release } = acquireDiffWorkers(scheme);
    await pool.initialize();
    return release;
  });
}
