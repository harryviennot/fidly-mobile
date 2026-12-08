/**
 * HMAC-SHA256 (RFC 2104) over a SHA-256 the caller provides, so the phone's
 * native digest does the hashing and no hash is written by hand here.
 */

export type Sha256 = (bytes: Uint8Array) => Promise<Uint8Array>;

const BLOCK_SIZE = 64;

function join(first: Uint8Array, second: Uint8Array): Uint8Array {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first);
  joined.set(second, first.length);
  return joined;
}

export async function hmacSha256(sha256: Sha256, key: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const block = new Uint8Array(BLOCK_SIZE);
  block.set(key.length > BLOCK_SIZE ? await sha256(key) : key);
  const inner = await sha256(join(block.map((byte) => byte ^ 0x36), message));
  return sha256(join(block.map((byte) => byte ^ 0x5c), inner));
}
