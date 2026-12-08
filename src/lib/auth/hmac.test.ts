import { describe, expect, it } from "bun:test";
import { createHmac, randomBytes } from "node:crypto";

import { hmacSha256 } from "./hmac";
import { nodeSha256 } from "./store-test-support";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const text = (value: string) => new TextEncoder().encode(value);

describe("HMAC-SHA256 over the platform's SHA-256", () => {
  // RFC 4231 test cases 1, 2 and 6 (a key longer than the block size).
  it.each([
    ["case 1", new Uint8Array(20).fill(0x0b), text("Hi There"), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"],
    ["case 2", text("Jefe"), text("what do ya want for nothing?"), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"],
    [
      "case 6",
      new Uint8Array(131).fill(0xaa),
      text("Test Using Larger Than Block-Size Key - Hash Key First"),
      "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54",
    ],
  ])("matches RFC 4231 %s", async (_name, key, message, expected) => {
    expect(hex(await hmacSha256(nodeSha256, key, message))).toBe(expected);
  });

  it.each([1, 32, 64, 65, 200])("matches node's HMAC for a %i byte key and messages of any length", async (keyLength) => {
    const key = new Uint8Array(randomBytes(keyLength));
    for (const length of [0, 1, 55, 56, 63, 64, 65, 300, 5000]) {
      const message = new Uint8Array(randomBytes(length));
      const expected = createHmac("sha256", key).update(message).digest("hex");

      expect(hex(await hmacSha256(nodeSha256, key, message))).toBe(expected);
    }
  });
});
