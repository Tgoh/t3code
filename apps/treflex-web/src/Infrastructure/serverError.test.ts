import { GitCommandError } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { describe, expect, it } from "vite-plus/test";

import { isServerError, refusalOf, serverError, serverFailure, thrownOf } from "./serverError";

describe("thrownOf", () => {
  it("makes a typed failure a server error with its message, and keeps a defect as it is", () => {
    const failed = thrownOf(Cause.fail(new Error("Thread not found")));
    expect(isServerError(failed)).toBe(true);
    expect((failed as Error).message).toBe("Thread not found");
    expect(isServerError(thrownOf(Cause.fail({ _tag: "Gone" })))).toBe(true);

    const bug = new TypeError("x is undefined");
    expect(thrownOf(Cause.die(bug))).toBe(bug);
  });

  it("gives a Git failure its detail and reason, not the operation and cwd", () => {
    const failure = (reason?: "authentication_failed") =>
      thrownOf(
        Cause.fail(
          new GitCommandError({
            operation: "GitCore.push",
            command: "git push",
            cwd: "G:\\Sorted\\Test\\repo",
            detail: "Authentication failed",
            ...(reason === undefined ? {} : { reason }),
          }),
        ),
      ) as Error;
    expect(failure("authentication_failed").message).toBe(
      "Authentication failed (authentication_failed)",
    );
    expect(failure().message).toBe("Authentication failed");
  });

  it("makes a request a dropped connection interrupted a server error", () => {
    const interrupted = thrownOf(Cause.interrupt());
    expect(isServerError(interrupted)).toBe(true);
    expect((interrupted as Error).message).toMatch(/connection/);
  });
});

describe("refusalOf", () => {
  it("answers with what the server said, and still throws a bug", async () => {
    expect(await refusalOf(Promise.resolve("taken"))).toBeNull();
    expect(await refusalOf(Promise.reject(serverFailure("destination exists")))).toBe(
      "destination exists",
    );
    await expect(refusalOf(Promise.reject(new TypeError("bug")))).rejects.toThrow(TypeError);
  });
});

describe("serverError", () => {
  it("returns a server error, a copy treflex rebuilt from one included, and rethrows anything else", () => {
    const refused = serverFailure("no");
    expect(Object.getPrototypeOf(refused)).toBe(Error.prototype);
    expect(serverError(refused)).toBe(refused);
    const copy = Object.assign(new Error("no"), { name: "ServerError" });
    expect(serverError(copy)).toBe(copy);
    expect(() => serverError(new TypeError("bug"))).toThrow(TypeError);
    expect(() => serverError({ name: "ServerError", message: "no" })).toThrow();
  });
});
