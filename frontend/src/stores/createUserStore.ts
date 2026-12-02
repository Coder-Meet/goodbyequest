import type { z } from "zod";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { safeStorage, type StoredJson } from "./storage";

export interface PersistedStoreOptions<State> {
  /** Bump when the stored shape changes, and handle the old shape in `migrate`. */
  version: number;
  /**
   * Stored data that does not pass is discarded, never trusted. Only the output has to be
   * `State`: the input is whatever was stored, so the schema may use `.default()` and `.catch()`.
   */
  schema: z.ZodType<State, z.ZodTypeDef, unknown>;
  /** The state before anything is stored, and after sign-out. */
  initialState: State;
  /**
   * Converts data written by an older version. Its result is still checked against `schema`, and
   * if it throws, the stored data is discarded.
   */
  migrate?: (stored: unknown, fromVersion: number) => unknown;
  /**
   * Runs when nothing is stored yet (for this user, or on this device) and returns data kept by
   * the app before the rebuild, or undefined. The result is checked against `schema` and saved;
   * a throw counts as nothing to import.
   * Pair it with one of the `importLegacy…` readers in legacyMigration.ts or
   * legacyScheduleMigration.ts, which answer once per browser, so only the first user to load the
   * store inherits the old value (and leave the old key, for a rollback).
   */
  importLegacy?: () => unknown;
}

export interface UserStoreOptions<State> extends PersistedStoreOptions<State> {
  /**
   * Keep what is stored for the user when they sign out. For data that is harmless to leave and
   * annoying to lose, such as course colours. Off by default: sign-out deletes the user's data.
   */
  keepOnSignOut?: boolean;
}

export type UserStore<State> = UseBoundStore<StoreApi<State>>;

interface Envelope {
  version: number;
  state: unknown;
  /**
   * Written by stores that keep their data on sign-out. Sign-out deletes every other key of the
   * user, including those of stores whose module has not loaded in this page (pages are lazy
   * chunks), so the stored data itself has to say that it stays.
   */
  keepOnSignOut?: true;
}

const VALID_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Device stores live under this scope. Clerk user ids ("user_…") can never collide with it. */
const DEVICE_SCOPE = "device";

const storageKey = (scope: string, name: string) => `gq:${scope}:${name}`;

/**
 * Two stores with one name would share a storage key, and a second user store would replace the
 * first in the registry, so the first would silently stop being reloaded and deleted when the
 * user changes (G-15). Hot reload runs a module again and re-creates its stores, so a repeat is
 * allowed on the dev server only. Vitest defines `import.meta.hot` as well, but never runs a module
 * twice within a test file, so tests get the check.
 */
const REPEAT_ALLOWED = import.meta.hot !== undefined && import.meta.env.MODE !== "test";

function assertUsableName(name: string, taken: boolean): void {
  if (!VALID_NAME.test(name)) {
    throw new Error(`Store name "${name}" must be lower-case words joined by hyphens.`);
  }
  if (taken && !REPEAT_ALLOWED) {
    throw new Error(`A store named "${name}" already exists.`);
  }
}

function isEnvelope(value: unknown): value is Envelope {
  return (
    typeof value === "object" &&
    value !== null &&
    "version" in value &&
    "state" in value &&
    typeof value.version === "number" &&
    Number.isInteger(value.version)
  );
}

/** What is in storage for a key, and whether it has to be written back. */
interface Loaded<State> {
  state: State;
  /** True when the state came from a legacy import and is not stored under the new key yet. */
  needsSave: boolean;
}

/**
 * Runs a store's own conversion code (`migrate`, `importLegacy`), whose input is whatever was
 * stored. A throw is treated like data that fails the schema: the data is discarded (G-16). Let
 * through, it would reach the layout effect that loads the stores and crash every page load.
 */
function tryConvert(
  key: string,
  step: "migrate" | "importLegacy",
  convert: () => unknown,
): { value: unknown } | null {
  try {
    return { value: convert() };
  } catch (error) {
    console.error(`${step} threw for ${key}; the data was discarded`, error);
    return null;
  }
}

function loadState<State>(key: string, options: PersistedStoreOptions<State>): Loaded<State> {
  const fresh: Loaded<State> = { state: options.initialState, needsSave: false };
  const stored = safeStorage.getJson(key);

  if (stored.kind === "missing") {
    const legacy = tryConvert(key, "importLegacy", () => options.importLegacy?.());
    if (legacy === null || legacy.value === undefined) return fresh;
    const parsed = options.schema.safeParse(legacy.value);
    return parsed.success ? { state: parsed.data, needsSave: true } : fresh;
  }

  if (stored.kind === "value" && isEnvelope(stored.value)) {
    const { version, state } = stored.value;
    // Written by a newer build (the user went back to an older deployment). It cannot be read
    // here, but it is left in place until this build has something of its own to write.
    if (version > options.version) return fresh;
    const current =
      version === options.version ? { value: state } : tryConvert(key, "migrate", () => options.migrate?.(state, version));
    const parsed = current === null ? null : options.schema.safeParse(current.value);
    if (parsed?.success) return { state: parsed.data, needsSave: version !== options.version };
  }

  // Not JSON, not our envelope, failed the schema, or an old version nobody can (or could) migrate.
  safeStorage.remove(key);
  return fresh;
}

function save<State>(key: string, version: number, state: State, keepOnSignOut = false): void {
  const envelope: Envelope = keepOnSignOut ? { version, state, keepOnSignOut: true } : { version, state };
  // A failed write (quota, blocked storage) leaves the state in memory, which is all we can do.
  safeStorage.setJson(key, envelope);
}

/** Whether stored data says it outlives sign-out. Anything unreadable does not. */
function isKeptOnSignOut(stored: StoredJson): boolean {
  return stored.kind === "value" && isEnvelope(stored.value) && stored.value.keepOnSignOut === true;
}

interface RegisteredStore {
  /** Replaces the state with what is stored for the current user (or the initial state). */
  load: () => void;
  keepOnSignOut: boolean;
}

// Keyed by name, so a module that runs again (hot reload in development) replaces its old store.
const registry = new Map<string, RegisteredStore>();
const deviceStoreNames = new Set<string>();
let currentUserId: string | null = null;

/**
 * A Zustand store for per-user UI state, persisted under `gq:<userId>:<name>` as
 * `{ version, state }`.
 *
 * The state is plain data; change it with `store.setState`. While nobody is signed in the store
 * stays in memory only. When the signed-in user changes, the store is reloaded from that user's
 * key, so one account can never read what another left behind (FRONTEND-MAP D5).
 */
export function createUserStore<State extends object>(name: string, options: UserStoreOptions<State>): UserStore<State> {
  assertUsableName(name, registry.has(name));
  const store = create<State>(() => options.initialState);

  // Set while the store is being replaced from storage, so loading is not written straight back.
  let replacing = false;
  const replace = (state: State) => {
    replacing = true;
    try {
      store.setState(state, true);
    } finally {
      replacing = false;
    }
  };

  const keepOnSignOut = options.keepOnSignOut ?? false;
  store.subscribe((state) => {
    if (replacing || currentUserId === null) return;
    save(storageKey(currentUserId, name), options.version, state, keepOnSignOut);
  });

  const registered: RegisteredStore = {
    load: () => {
      if (currentUserId === null) {
        replace(options.initialState);
        return;
      }
      const key = storageKey(currentUserId, name);
      const loaded = loadState(key, options);
      replace(loaded.state);
      if (loaded.needsSave) save(key, options.version, loaded.state, keepOnSignOut);
    },
    keepOnSignOut,
  };
  registry.set(name, registered);
  registered.load();

  return store;
}

/**
 * A Zustand store for state that belongs to the browser, not to an account (the tour, the sidebar
 * preference). Persisted under `gq:device:<name>`, loaded once, and never cleared on sign-out.
 */
export function createDeviceStore<State extends object>(
  name: string,
  options: PersistedStoreOptions<State>,
): UserStore<State> {
  assertUsableName(name, deviceStoreNames.has(name));
  deviceStoreNames.add(name);
  const key = storageKey(DEVICE_SCOPE, name);
  const loaded = loadState(key, options);
  const store = create<State>(() => loaded.state);
  if (loaded.needsSave) save(key, options.version, loaded.state);
  store.subscribe((state) => save(key, options.version, state));
  return store;
}

/**
 * Tells every user store who is signed in (null for nobody) and loads that user's stored state.
 * Calling it again with the same user does nothing.
 */
export function setStoreUser(userId: string | null): void {
  if (userId === currentUserId) return;
  currentUserId = userId;
  for (const store of registry.values()) store.load();
}

/** The user the stores are currently loaded for. */
export function getStoreUser(): string | null {
  return currentUserId;
}

/**
 * Sign-out: deletes everything stored under `gq:<userId>:`, except the data of stores that keep
 * it, and, if that user is the current one, first puts every store back to its initial state in
 * memory, so nothing written afterwards lands under the old user's keys. Keys of stores whose
 * module has not loaded in this page are deleted too, unless their data says it stays.
 */
export function resetUserStores(userId: string): void {
  if (currentUserId === userId) setStoreUser(null);
  const prefix = storageKey(userId, "");
  for (const key of safeStorage.keys()) {
    if (!key.startsWith(prefix)) continue;
    const store = registry.get(key.slice(prefix.length));
    // A loaded store's own option is the rule; the stored marker stands in for one not loaded.
    const keep = store === undefined ? isKeptOnSignOut(safeStorage.getJson(key)) : store.keepOnSignOut;
    if (!keep) safeStorage.remove(key);
  }
}
