/** Same shape as `createEncryptedStore(...)` and AsyncStorage. */
export interface StringStorage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

/** Tails of the per-key operation chains, shared by every store in the process. */
const chains = new Map<string, Promise<unknown>>();

/**
 * Runs `task` after everything already queued for `key`, so two changes to one
 * stored list never read the same old copy and overwrite each other. A task
 * that fails does not hold up the next one; its caller still sees the failure.
 */
export function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return run;
}
