import * as aesjs from "aes-js";

import { serialized } from "../offline/storage";
import { hmacSha256, type Sha256 } from "./hmac";
import { itemKindOf, type ItemKind } from "./item-kind";

/** Per-item encryption keys (SecureStore on device). */
export interface KeyStore {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}

/** Ciphertext (AsyncStorage on device). */
export interface DataStore {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

/** Why a stored value was not used, or set aside. Never carries the item's name. */
export interface StoreEvent {
  reason:
    /** The value does not match its key: another key, or a changed value. */
    | "integrity"
    /** The stored text is not a value this store wrote. */
    | "malformed"
    /** A value exists and its key does not. */
    | "key_missing"
    /** The key could not be read (a locked phone). */
    | "key_unavailable"
    /** A value with no key was kept aside before the item got a new key. */
    | "value_kept";
  item: ItemKind;
}

export interface EncryptedStoreDeps {
  keys: KeyStore;
  data: DataStore;
  randomBytes: (count: number) => Uint8Array;
  /** The phone's SHA-256, for the check on every stored value. */
  sha256: Sha256;
  /** Told once per kind of item and reason per launch. */
  report?: (event: StoreEvent) => void;
}

const KEY_PREFIX = "secure_key_";
/** Where a value with no key is kept while its item starts over with a new one. */
const KEPT_ASIDE_SUFFIX = ".unreadable";
// `v3:<counter hex>:<ciphertext hex>:<check hex>`: AES-256-CTR with an HMAC-SHA256
// check over the item's name, the counter and the ciphertext, so a value read
// with the wrong key, or changed, or moved to another item, is refused.
const CHECKED_PREFIX = "v3:";
// `v2:<counter hex>:<ciphertext hex>` is the same without the check. A bare hex
// value is the older format still, encrypted with counter 1. Both are read, and
// accepted only when the decrypted bytes are valid UTF-8.
const FORMAT_PREFIX = "v2:";

const encoder = aesjs.utils.utf8;
const { hex } = aesjs.utils;

const isHex = (text: string) => /^(?:[0-9a-f]{2})*$/i.test(text);

/** RFC 3629: random bytes from a wrong key are valid UTF-8 with vanishing odds. */
function isValidUtf8(bytes: Uint8Array): boolean {
  const continuation = (at: number) => at < bytes.length && (bytes[at] & 0xc0) === 0x80;
  let i = 0;
  while (i < bytes.length) {
    const lead = bytes[i];
    if (lead < 0x80) {
      i += 1;
    } else if (lead >= 0xc2 && lead <= 0xdf) {
      if (!continuation(i + 1)) return false;
      i += 2;
    } else if (lead >= 0xe0 && lead <= 0xef) {
      if (!continuation(i + 1) || !continuation(i + 2)) return false;
      if (lead === 0xe0 && bytes[i + 1] < 0xa0) return false;
      if (lead === 0xed && bytes[i + 1] > 0x9f) return false;
      i += 3;
    } else if (lead >= 0xf0 && lead <= 0xf4) {
      if (!continuation(i + 1) || !continuation(i + 2) || !continuation(i + 3)) return false;
      if (lead === 0xf0 && bytes[i + 1] < 0x90) return false;
      if (lead === 0xf4 && bytes[i + 1] > 0x8f) return false;
      i += 4;
    } else {
      return false;
    }
  }
  return true;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a[i] ^ b[i];
  return difference === 0;
}

type Opened = { ok: true; value: string } | { ok: false; reason: "integrity" | "malformed" };

/**
 * AES-256-CTR storage: one key per item in the key store, the ciphertext in the
 * data store.
 *
 * The key is created once and reused, so rewriting an item is a single data
 * write: an interrupted or failed write leaves the previous value readable.
 * Every write draws a fresh random counter, so the key never encrypts twice
 * from the same counter.
 *
 * A key is never created for an item that still has a value: a value whose key
 * is gone is kept aside and the item starts over, so a new key never sits next
 * to a value it cannot open. A value that does not match its key reads as
 * nothing, never as text. Changes to one item run one after another.
 */
export function createEncryptedStore({
  keys,
  data,
  randomBytes,
  sha256,
  report = (event) => console.warn("[encrypted-store] stored value not used:", event.item, event.reason),
}: EncryptedStoreDeps) {
  const reported = new Set<string>();

  function tell(reason: StoreEvent["reason"], name: string) {
    const item = itemKindOf(name);
    const id = `${item}:${reason}`;
    if (reported.has(id)) return;
    reported.add(id);
    try {
      report({ reason, item });
    } catch {
      // A broken reporter must not take storage down with it.
    }
  }

  async function readKey(name: string): Promise<Uint8Array | null> {
    const stored = await keys.getItemAsync(`${KEY_PREFIX}${name}`);
    return stored ? hex.toBytes(stored) : null;
  }

  async function checkFor(
    encryptionKey: Uint8Array,
    name: string,
    counterHex: string,
    ciphertextHex: string
  ): Promise<Uint8Array> {
    const macKey = await hmacSha256(sha256, encryptionKey, encoder.toBytes("stampeo-store-mac-key-v3"));
    return hmacSha256(
      sha256,
      macKey,
      encoder.toBytes(`stampeo-store-v3\u0000${name}\u0000${counterHex}\u0000${ciphertextHex}`)
    );
  }

  function decryptBytes(encryptionKey: Uint8Array, counter: Uint8Array | number, ciphertextHex: string): Uint8Array {
    const cipher = new aesjs.ModeOfOperation.ctr(encryptionKey, new aesjs.Counter(counter));
    return cipher.decrypt(hex.toBytes(ciphertextHex));
  }

  async function open(encryptionKey: Uint8Array, name: string, stored: string): Promise<Opened> {
    try {
      if (stored.startsWith(CHECKED_PREFIX)) {
        const [counterHex, ciphertextHex, tagHex, ...extra] = stored.slice(CHECKED_PREFIX.length).split(":");
        if (extra.length > 0 || counterHex?.length !== 32 || tagHex?.length !== 64) return { ok: false, reason: "malformed" };
        if (![counterHex, ciphertextHex, tagHex].every((part) => part !== undefined && isHex(part))) {
          return { ok: false, reason: "malformed" };
        }
        const expected = await checkFor(encryptionKey, name, counterHex, ciphertextHex);
        if (!sameBytes(expected, hex.toBytes(tagHex))) return { ok: false, reason: "integrity" };
        return { ok: true, value: encoder.fromBytes(decryptBytes(encryptionKey, hex.toBytes(counterHex), ciphertextHex)) };
      }

      let bytes: Uint8Array;
      if (stored.startsWith(FORMAT_PREFIX)) {
        const [counterHex, ciphertextHex, ...extra] = stored.slice(FORMAT_PREFIX.length).split(":");
        if (extra.length > 0 || counterHex?.length !== 32 || ciphertextHex === undefined) return { ok: false, reason: "malformed" };
        if (!isHex(counterHex) || !isHex(ciphertextHex)) return { ok: false, reason: "malformed" };
        bytes = decryptBytes(encryptionKey, hex.toBytes(counterHex), ciphertextHex);
      } else {
        if (!isHex(stored)) return { ok: false, reason: "malformed" };
        bytes = decryptBytes(encryptionKey, 1, stored);
      }
      // No check was saved with this value: only text that decrypts to valid UTF-8 is believed.
      return isValidUtf8(bytes) ? { ok: true, value: encoder.fromBytes(bytes) } : { ok: false, reason: "integrity" };
    } catch {
      return { ok: false, reason: "malformed" };
    }
  }

  /**
   * The key for an item that has none yet. Anything stored under the name is
   * copied aside and removed first, so no moment has a new key next to a value
   * it cannot open; if any step fails nothing after it has happened.
   */
  async function makeKey(name: string): Promise<Uint8Array> {
    const existing = await data.getItem(name);
    if (existing) {
      await data.setItem(`${name}${KEPT_ASIDE_SUFFIX}`, existing);
      tell("value_kept", name);
      await data.removeItem(name);
    }
    const created = randomBytes(32);
    await keys.setItemAsync(`${KEY_PREFIX}${name}`, hex.fromBytes(created));
    return created;
  }

  const inOrder = <T>(name: string, task: () => Promise<T>) => serialized(`encrypted-store:${name}`, task);

  return {
    async getItem(name: string): Promise<string | null> {
      try {
        const stored = await data.getItem(name);
        if (!stored) return null;
        let encryptionKey: Uint8Array | null;
        try {
          encryptionKey = await readKey(name);
        } catch {
          tell("key_unavailable", name);
          return null;
        }
        if (!encryptionKey) {
          tell("key_missing", name);
          return null;
        }
        const opened = await open(encryptionKey, name, stored);
        if (!opened.ok) {
          tell(opened.reason, name);
          return null;
        }
        return opened.value;
      } catch (error) {
        console.error("[encrypted-store] getItem error:", error);
        return null;
      }
    },

    setItem(name: string, value: string): Promise<void> {
      return inOrder(name, async () => {
        try {
          const encryptionKey = (await readKey(name)) ?? (await makeKey(name));
          const counter = randomBytes(16);
          const cipher = new aesjs.ModeOfOperation.ctr(encryptionKey, new aesjs.Counter(counter));
          const counterHex = hex.fromBytes(counter);
          const ciphertextHex = hex.fromBytes(cipher.encrypt(encoder.toBytes(value)));
          const tag = await checkFor(encryptionKey, name, counterHex, ciphertextHex);
          await data.setItem(name, `${CHECKED_PREFIX}${counterHex}:${ciphertextHex}:${hex.fromBytes(tag)}`);
        } catch (error) {
          console.error("[encrypted-store] setItem error:", error);
          throw error;
        }
      });
    },

    removeItem(name: string): Promise<void> {
      return inOrder(name, async () => {
        // Each step is tried whatever became of the one before.
        const steps = [
          () => data.removeItem(name),
          () => data.removeItem(`${name}${KEPT_ASIDE_SUFFIX}`),
          () => keys.deleteItemAsync(`${KEY_PREFIX}${name}`),
        ];
        for (const step of steps) {
          try {
            await step();
          } catch (error) {
            console.error("[encrypted-store] removeItem error:", error);
          }
        }
      });
    },
  };
}
