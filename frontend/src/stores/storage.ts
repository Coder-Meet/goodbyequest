/**
 * Browser storage that cannot throw. Private windows, blocked site data, a full quota and
 * sandboxed frames all make the raw API throw; here a failed read is "nothing stored" and a
 * failed write is reported as `false`. This is the only file allowed to touch localStorage or
 * sessionStorage.
 */
export interface SafeStorage {
  get: (key: string) => string | null;
  /** Returns false when the value could not be stored (quota full, storage blocked). */
  set: (key: string, value: string) => boolean;
  remove: (key: string) => void;
  /** Every key currently stored, for migrations that match by prefix. */
  keys: () => string[];
  /** Reads a JSON value, telling "nothing stored" apart from "stored but not JSON". */
  getJson: (key: string) => StoredJson;
  /** Returns false when the value cannot be serialised or stored. */
  setJson: (key: string, value: unknown) => boolean;
}

export type StoredJson = { kind: "missing" } | { kind: "unreadable" } | { kind: "value"; value: unknown };

function createSafeStorage(open: () => Storage): SafeStorage {
  // Each call opens the storage again: merely reading `window.localStorage` can throw.
  function attempt<T>(action: (storage: Storage) => T, fallback: T): T {
    try {
      return action(open());
    } catch {
      return fallback;
    }
  }

  const get = (key: string) => attempt((storage) => storage.getItem(key), null);
  const set = (key: string, value: string) =>
    attempt((storage) => {
      storage.setItem(key, value);
      return true;
    }, false);

  return {
    get,
    set,
    remove: (key) => attempt((storage) => storage.removeItem(key), undefined),
    keys: () =>
      attempt((storage) => {
        const keys: string[] = [];
        for (let index = 0; index < storage.length; index += 1) {
          const key = storage.key(index);
          if (key !== null) keys.push(key);
        }
        return keys;
      }, []),
    getJson: (key) => {
      const raw = get(key);
      if (raw === null) return { kind: "missing" };
      try {
        return { kind: "value", value: JSON.parse(raw) as unknown };
      } catch {
        return { kind: "unreadable" };
      }
    },
    setJson: (key, value) => {
      let text: string | undefined;
      try {
        // Throws on cycles and BigInt; returns undefined for values JSON cannot hold at all.
        text = JSON.stringify(value);
      } catch {
        return false;
      }
      return text !== undefined && set(key, text);
    },
  };
}

/** Survives reloads and is shared between tabs. */
export const safeStorage = createSafeStorage(() => window.localStorage);

/** Lives as long as the tab. */
export const safeSessionStorage = createSafeStorage(() => window.sessionStorage);
