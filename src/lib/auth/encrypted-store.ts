import * as aesjs from "aes-js";

import { serialized } from "../offline/storage";
import { hmacSha256, type Sha256 } from "./hmac";
import { describeError, itemKindOf, type ItemKind } from "./item-kind";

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
    | "value_kept"
    /** An item that was saved with the check holds a value without it. */
    | "downgrade";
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
// `v3:<counter hex>:<ciphertext hex>:<check hex>`: AES-256-CTR under a subkey of
// the item's key, with an HMAC-SHA256 check (under another subkey) over the
// item's name, the counter and the ciphertext. The check refuses a value that was
// read with the wrong key, altered, or moved to another item, for anyone who can
// write the data store but not the keychain. It does not stop a rollback to an
// older valid value of the same item, and does not hide a value's length.
const CHECKED_PREFIX = "v3:";
// The keychain holds each item's key. A key that starts with `v3:` marks an item
// that has been saved with the check: from then on only v3 values are accepted
// for it, so a rewrite in an older format cannot strip the check (CTR is
// malleable, and an older value has none).
const CHECKED_KEY_PREFIX = "v3:";
// `v2:<counter hex>:<ciphertext hex>` is the older format, without the check and
// encrypted under the key itself. A bare hex value is the one before it, with
// counter 1. Both are still read for an item not yet marked, and accepted only
// when the decrypted bytes are valid UTF-8.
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

type Opened = { ok: true; value: string } | { ok: false; reason: "integrity" | "malformed" | "downgrade" };

interface ItemKey {
  /** The key as stored, without the mark. */
  bytes: Uint8Array;
  hex: string;
  /** The item has been saved with the check. */
  checkedOnly: boolean;
}

interface Subkeys {
  /** Encrypts a v3 value. */
  aes: Uint8Array;
  /** Checks a v3 value. */
  mac: Uint8Array;
}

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
 * nothing, never as text. Changes to one item run one after another. The stored
 * key is never used itself for a v3 value: an encryption key and a check key are
 * derived from it, once per item per launch.
 */
export function createEncryptedStore({
  keys,
  data,
  randomBytes,
  sha256,
  report = (event) => console.warn("[encrypted-store] stored value not used:", event.item, event.reason),
}: EncryptedStoreDeps) {
  const reported = new Set<string>();
  /** The subkeys of each item's current key, so they are derived once per item. */
  const derived = new Map<string, { keyHex: string; subkeys: Subkeys }>();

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

  /** Names the kind of item and the error's code or class, never the item or the message. */
  function logFailure(operation: string, name: string, error: unknown) {
    console.error("[encrypted-store]", operation, "failed:", itemKindOf(name), describeError(error));
  }

  const toItemKey = (stored: string): ItemKey => {
    const checkedOnly = stored.startsWith(CHECKED_KEY_PREFIX);
    const keyHex = checkedOnly ? stored.slice(CHECKED_KEY_PREFIX.length) : stored;
    return { bytes: hex.toBytes(keyHex), hex: keyHex, checkedOnly };
  };

  async function readKey(name: string): Promise<ItemKey | null> {
    const stored = await keys.getItemAsync(`${KEY_PREFIX}${name}`);
    return stored ? toItemKey(stored) : null;
  }

  async function subkeysFor(name: string, key: ItemKey): Promise<Subkeys> {
    const known = derived.get(name);
    if (known && known.keyHex === key.hex) return known.subkeys;
    const subkeys = {
      aes: await hmacSha256(sha256, key.bytes, encoder.toBytes("stampeo-store-aes-key-v3")),
      mac: await hmacSha256(sha256, key.bytes, encoder.toBytes("stampeo-store-mac-key-v3")),
    };
    derived.set(name, { keyHex: key.hex, subkeys });
    return subkeys;
  }

  function checkFor(
    mac: Uint8Array,
    name: string,
    counterHex: string,
    ciphertextHex: string
  ): Promise<Uint8Array> {
    return hmacSha256(
      sha256,
      mac,
      encoder.toBytes(`stampeo-store-v3\u0000${name}\u0000${counterHex}\u0000${ciphertextHex}`)
    );
  }

  function decryptBytes(encryptionKey: Uint8Array, counter: Uint8Array | number, ciphertextHex: string): Uint8Array {
    const cipher = new aesjs.ModeOfOperation.ctr(encryptionKey, new aesjs.Counter(counter));
    return cipher.decrypt(hex.toBytes(ciphertextHex));
  }

  async function open(key: ItemKey, name: string, stored: string): Promise<Opened> {
    try {
      if (stored.startsWith(CHECKED_PREFIX)) {
        const [counterHex, ciphertextHex, tagHex, ...extra] = stored.slice(CHECKED_PREFIX.length).split(":");
        if (extra.length > 0 || counterHex?.length !== 32 || tagHex?.length !== 64) return { ok: false, reason: "malformed" };
        if (![counterHex, ciphertextHex, tagHex].every((part) => part !== undefined && isHex(part))) {
          return { ok: false, reason: "malformed" };
        }
        const { aes, mac } = await subkeysFor(name, key);
        const expected = await checkFor(mac, name, counterHex, ciphertextHex);
        if (!sameBytes(expected, hex.toBytes(tagHex))) return { ok: false, reason: "integrity" };
        return { ok: true, value: encoder.fromBytes(decryptBytes(aes, hex.toBytes(counterHex), ciphertextHex)) };
      }

      // An item that has been saved with the check takes nothing without it.
      if (key.checkedOnly) return { ok: false, reason: "downgrade" };

      let bytes: Uint8Array;
      if (stored.startsWith(FORMAT_PREFIX)) {
        const [counterHex, ciphertextHex, ...extra] = stored.slice(FORMAT_PREFIX.length).split(":");
        if (extra.length > 0 || counterHex?.length !== 32 || ciphertextHex === undefined) return { ok: false, reason: "malformed" };
        if (!isHex(counterHex) || !isHex(ciphertextHex)) return { ok: false, reason: "malformed" };
        bytes = decryptBytes(key.bytes, hex.toBytes(counterHex), ciphertextHex);
      } else {
        if (!isHex(stored)) return { ok: false, reason: "malformed" };
        bytes = decryptBytes(key.bytes, 1, stored);
      }
      // No check was saved with this value: only text that decrypts to valid UTF-8 is believed.
      return isValidUtf8(bytes) ? { ok: true, value: encoder.fromBytes(bytes) } : { ok: false, reason: "integrity" };
    } catch {
      return { ok: false, reason: "malformed" };
    }
  }

  /**
   * The key for an item that has none yet, marked as an item that is only ever
   * saved with the check. Anything stored under the name is copied aside and
   * removed first, so no moment has a new key next to a value it cannot open; if
   * any step fails nothing after it has happened.
   */
  async function makeKey(name: string): Promise<ItemKey> {
    const existing = await data.getItem(name);
    if (existing) {
      await data.setItem(`${name}${KEPT_ASIDE_SUFFIX}`, existing);
      tell("value_kept", name);
      await data.removeItem(name);
    }
    const created = hex.fromBytes(randomBytes(32));
    await keys.setItemAsync(`${KEY_PREFIX}${name}`, `${CHECKED_KEY_PREFIX}${created}`);
    return toItemKey(`${CHECKED_KEY_PREFIX}${created}`);
  }

  /**
   * Marks an item saved before the mark existed, now that a value with the check
   * is stored for it. After the value, so a failure here costs nothing: the next
   * write marks it.
   */
  async function markChecked(name: string, key: ItemKey): Promise<void> {
    try {
      await keys.setItemAsync(`${KEY_PREFIX}${name}`, `${CHECKED_KEY_PREFIX}${key.hex}`);
    } catch (error) {
      logFailure("marking an item", name, error);
    }
  }

  const inOrder = <T>(name: string, task: () => Promise<T>) => serialized(`encrypted-store:${name}`, task);

  return {
    async getItem(name: string): Promise<string | null> {
      try {
        const stored = await data.getItem(name);
        if (!stored) return null;
        let key: ItemKey | null;
        try {
          key = await readKey(name);
        } catch {
          tell("key_unavailable", name);
          return null;
        }
        if (!key) {
          tell("key_missing", name);
          return null;
        }
        const opened = await open(key, name, stored);
        if (!opened.ok) {
          tell(opened.reason, name);
          return null;
        }
        return opened.value;
      } catch (error) {
        logFailure("reading", name, error);
        return null;
      }
    },

    setItem(name: string, value: string): Promise<void> {
      return inOrder(name, async () => {
        try {
          const key = (await readKey(name)) ?? (await makeKey(name));
          const { aes, mac } = await subkeysFor(name, key);
          const counter = randomBytes(16);
          const cipher = new aesjs.ModeOfOperation.ctr(aes, new aesjs.Counter(counter));
          const counterHex = hex.fromBytes(counter);
          const ciphertextHex = hex.fromBytes(cipher.encrypt(encoder.toBytes(value)));
          const tag = await checkFor(mac, name, counterHex, ciphertextHex);
          await data.setItem(name, `${CHECKED_PREFIX}${counterHex}:${ciphertextHex}:${hex.fromBytes(tag)}`);
          if (!key.checkedOnly) await markChecked(name, key);
        } catch (error) {
          logFailure("saving", name, error);
          throw error;
        }
      });
    },

    removeItem(name: string): Promise<void> {
      return inOrder(name, async () => {
        derived.delete(name);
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
            logFailure("forgetting", name, error);
          }
        }
      });
    },
  };
}
