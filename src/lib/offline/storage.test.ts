import { describe, expect, it } from "bun:test";

import { serialized } from "./storage";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("work on one key of the phone's storage", () => {
  it("runs one task at a time for the same key, in the order it was asked", async () => {
    const log: string[] = [];
    const slow = serialized("k", async () => {
      log.push("slow:start");
      await tick();
      await tick();
      log.push("slow:end");
    });
    const fast = serialized("k", async () => {
      log.push("fast");
    });

    await Promise.all([slow, fast]);

    expect(log).toEqual(["slow:start", "slow:end", "fast"]);
  });

  it("lets different keys run side by side", async () => {
    const log: string[] = [];
    const a = serialized("a", async () => {
      await tick();
      await tick();
      log.push("a");
    });
    const b = serialized("b", async () => {
      log.push("b");
    });

    await Promise.all([a, b]);

    expect(log).toEqual(["b", "a"]);
  });

  it("does not let a failed task block the next one, and still reports the failure to its caller", async () => {
    const failed = serialized("k2", async () => {
      throw new Error("disk full");
    });
    const next = serialized("k2", async () => "ok");

    await expect(failed).rejects.toThrow("disk full");
    expect(await next).toBe("ok");
  });
});
