// Extension settings, shared by the popup and the content scripts. The values
// live in chrome.storage.local; each context keeps its own copy and follows
// changes made anywhere else.
export const defaults = Object.freeze({
  hideRelated: 0,
  wideLayout: 0,
  pinPlayer: 0,
  autoMiniPlayer: 1,
  fabVisible: 1,
  shortsAsVideos: 1,
  captionScale: 100,
} as const);

export type SettingKey = keyof typeof defaults;
type SettingValues = Record<SettingKey, number>;

export interface Settings {
  readonly defaults: typeof defaults;
  readonly ready: Promise<void>;
  get(key: SettingKey): number;
  set(key: SettingKey, value: number | boolean): Promise<void>;
  readonly loaded: boolean;
  readonly available: boolean;
  subscribe(listener: (keys: SettingKey[]) => void): () => void;
}

const keys = Object.keys(defaults) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(defaults, key);
}

function normalize(key: SettingKey, value: unknown): number {
  if (key === "captionScale") {
    const number = Number(value);
    return Number.isFinite(number) ? Math.round(Math.min(200, Math.max(50, number)) / 10) * 10 : 100;
  }
  return value === undefined ? defaults[key] : value === false || value === 0 ? 0 : 1;
}

// Preferences that versions before 2.0 kept in YouTube's localStorage.
function legacySettings(): Partial<SettingValues> {
  const legacy: Partial<SettingValues> = {};
  if (location.hostname !== "www.youtube.com") return legacy;
  try {
    for (const [key, oldKey, enabled] of [
      ["hideRelated", "related_display", "display_none"],
      ["wideLayout", "right_blank_display", "display_none"],
      ["pinPlayer", "Hovering_status", "on"],
    ] as const) {
      const value = localStorage.getItem(oldKey);
      if (value !== null) legacy[key] = value === enabled ? 1 : 0;
    }
    const scale = localStorage.getItem("caption_scale");
    if (scale !== null) legacy.captionScale = normalize("captionScale", scale);
  } catch { /* Storage can be unavailable on a restricted page. */ }
  return legacy;
}

export function createSettings(): Settings {
  const legacy = legacySettings();
  const values: SettingValues = { ...defaults, ...legacy };
  const listeners = new Set<(keys: SettingKey[]) => void>();
  const received = new Set<SettingKey>();
  let loaded = false;
  let storageAvailable = false;
  let writes: Promise<void> = Promise.resolve();

  function apply(changes: Record<string, unknown>): void {
    const changed: SettingKey[] = [];
    for (const [key, value] of Object.entries(changes)) {
      if (!isSettingKey(key)) continue;
      const next = normalize(key, value);
      if (values[key] === next) continue;
      values[key] = next;
      changed.push(key);
    }
    if (loaded && changed.length) for (const listener of listeners) listener(changed);
  }
  async function initialize(): Promise<void> {
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        const updates: Record<string, unknown> = {};
        for (const key of keys) {
          if (!Object.hasOwn(changes, key)) continue;
          received.add(key);
          updates[key] = changes[key].newValue;
        }
        apply(updates);
      });
      const stored: Record<string, unknown> = await chrome.storage.local.get(keys);
      const migration: Partial<SettingValues> = {};
      for (const key of keys) {
        // A live change takes priority over the initial read and old preferences.
        if (received.has(key)) continue;
        if (Object.hasOwn(stored, key)) values[key] = normalize(key, stored[key]);
        else if (Object.hasOwn(legacy, key)) migration[key] = values[key];
      }
      storageAvailable = true;
      if (Object.keys(migration).length) {
        try { await chrome.storage.local.set(migration); } catch { /* Keep the loaded preferences. */ }
      }
    } catch { /* Keep defaults and old preferences if the extension context was invalidated. */ }
    loaded = true;
  }
  const ready = initialize();

  function set(key: SettingKey, value: number | boolean): Promise<void> {
    if (!isSettingKey(key)) return Promise.reject(new Error("Unknown setting"));
    const next = normalize(key, value);
    const pending = writes.then(async () => {
      await ready;
      if (!storageAvailable) throw new Error("Extension settings are unavailable");
      await chrome.storage.local.set({ [key]: next });
      apply({ [key]: next });
    });
    // Serialize slider updates and clicks without blocking later retries after a failure.
    writes = pending.catch(() => {});
    return pending;
  }

  return {
    defaults,
    ready,
    get: (key) => values[key],
    set,
    get loaded() { return loaded; },
    get available() { return storageAvailable; },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
