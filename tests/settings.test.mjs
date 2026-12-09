// Tests for src/shared/settings.ts: defaults, stored values, migration of the
// pre-2.0 localStorage preferences, value normalization and change events.
// The module runs against a fake chrome.storage, localStorage and location.
// Usage: pnpm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../src/shared/settings.ts", import.meta.url))],
  bundle: true,
  format: "iife",
  globalName: "__settings",
  write: false,
});
const code = outputFiles[0].text;

function fakeChrome(stored = {}) {
  const data = { ...stored };
  const listeners = [];
  const setCalls = [];
  return {
    listeners,
    setCalls,
    storage: {
      local: {
        async get(keys) {
          return Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]]));
        },
        async set(items) {
          setCalls.push({ ...items });
          const changes = {};
          for (const [key, value] of Object.entries(items)) {
            changes[key] = { oldValue: data[key], newValue: value };
            data[key] = value;
          }
          setTimeout(() => listeners.forEach((listener) => listener(changes, "local")));
        },
      },
      onChanged: { addListener: (listener) => listeners.push(listener) },
    },
  };
}
function load({ stored = {}, legacy = {}, hostname = "www.youtube.com" } = {}) {
  const chrome = fakeChrome(stored);
  const localStorage = { getItem: (key) => (key in legacy ? legacy[key] : null) };
  const module = new Function("chrome", "location", "localStorage", `${code}\nreturn __settings;`)(
    chrome, { hostname }, localStorage,
  );
  return { chrome, module };
}

test("기본값이 v2.0.3과 같다", () => {
  const { module } = load();
  assert.deepEqual({ ...module.defaults }, {
    hideRelated: 0, wideLayout: 0, pinPlayer: 0, autoMiniPlayer: 1, fabVisible: 1, shortsAsVideos: 1, captionScale: 100,
  });
});

test("저장된 값이 기본값보다 우선한다", async () => {
  const { module } = load({ stored: { captionScale: 130, shortsAsVideos: 0 } });
  const settings = module.createSettings();
  await settings.ready;
  assert.equal(settings.get("captionScale"), 130);
  assert.equal(settings.get("shortsAsVideos"), 0);
  assert.equal(settings.available, true);
});

test("예전 YouTube 설정을 한 번 옮긴다", async () => {
  const { module, chrome } = load({ legacy: { related_display: "display_none", caption_scale: "150" } });
  const settings = module.createSettings();
  await settings.ready;
  assert.equal(settings.get("hideRelated"), 1);
  assert.equal(settings.get("captionScale"), 150);
  assert.deepEqual(chrome.setCalls, [{ hideRelated: 1, captionScale: 150 }]);
});

// The usual upgrade: 2.0.x saved settings but never removed the old keys.
test("저장된 값이 예전 localStorage 값보다 우선하고, 없는 키만 옮긴다", async () => {
  const { module, chrome } = load({
    stored: { hideRelated: 0 },
    legacy: { related_display: "display_none", caption_scale: "150" },
  });
  const settings = module.createSettings();
  await settings.ready;
  assert.equal(settings.get("hideRelated"), 0);
  assert.equal(settings.get("captionScale"), 150);
  assert.deepEqual(chrome.setCalls, [{ captionScale: 150 }]);
});

test("YouTube가 아닌 곳(팝업)은 예전 값을 옮기지 않는다", async () => {
  const { module, chrome } = load({ hostname: "abcdefghijklmnop", legacy: { related_display: "display_none" } });
  const settings = module.createSettings();
  await settings.ready;
  assert.equal(settings.get("hideRelated"), 0);
  assert.deepEqual(chrome.setCalls, []);
});

test("captionScale은 범위 안으로 자르고 10 단위로 맞춘다", async () => {
  const { module } = load();
  const settings = module.createSettings();
  await settings.ready;
  for (const [input, expected] of [[999, 200], [44, 50], [134, 130]]) {
    await settings.set("captionScale", input);
    assert.equal(settings.get("captionScale"), expected, `set(${input})`);
  }
});

test("다른 곳의 변경을 구독자에게 알린다", async () => {
  const { module, chrome } = load();
  const settings = module.createSettings();
  await settings.ready;
  const received = [];
  settings.subscribe((keys) => received.push(keys));
  for (const listener of chrome.listeners) listener({ shortsAsVideos: { newValue: 0 } }, "local");
  assert.deepEqual(received, [["shortsAsVideos"]]);
  assert.equal(settings.get("shortsAsVideos"), 0);
});
