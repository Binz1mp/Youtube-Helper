// Simulation tests for src/content/shorts.ts.
// A fake tab models full page loads (with YouTube's server bounce of /watch to
// /shorts/), YouTube's in-page app navigation (yt-navigate / -start / -finish),
// history traversal and per-tab sessionStorage / per-origin localStorage.
// Usage: pnpm test   (SCRIPT=<path> tests another copy of the module)
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const SCRIPT = process.env.SCRIPT || fileURLToPath(new URL("../src/content/shorts.ts", import.meta.url));
const { outputFiles } = await build({ entryPoints: [SCRIPT], bundle: true, format: "iife", globalName: "__shorts", write: false });
// The harness passes the fake settings in as globalThis.youtubeHelperSettings.
const code = `${outputFiles[0].text}\n__shorts.startShorts(globalThis.youtubeHelperSettings);`;
const ORIGIN = "https://www.youtube.com";
const A = "AAAAAAAAAAA";
const B = "BBBBBBBBBBB";
const C = "CCCCCCCCCCC";
const MAX_LOADS = 30;

async function flush() { for (let i = 0; i < 20; i++) await Promise.resolve(); }

class Clock {
  now = 1_000_000;
  timers = [];
  seq = 0;
  setTimeout(fn, ms = 0) { const id = ++this.seq; this.timers.push({ id, at: this.now + ms, fn }); return id; }
  clearTimeout(id) { this.timers = this.timers.filter((t) => t.id !== id); }
  async advance(ms) {
    const end = this.now + ms;
    for (;;) {
      await flush();
      this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.now = next.at;
      next.fn();
    }
    this.now = end;
    await flush();
  }
}

class MemStorage {
  map = new Map();
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

class Browser {
  constructor(opts = {}) {
    this.opts = {
      bounceReload: false, // server answers /watch?v=ID with 303 to /shorts/ID
      bounceInPage: false, // the app sends an in-page /watch navigation back to /shorts/ID
      ignoreInPage: false, // the app ignores an in-page /watch navigation
      initDelay: 300, navDelay: 150, loadDelay: 400, enabled: 1, ...opts,
    };
    this.clock = new Clock();
    this.localStorage = new MemStorage();
  }
  newTab() { return new Tab(this); }
  serve(url) {
    const u = new URL(url, ORIGIN);
    if (this.opts.bounceReload && u.pathname === "/watch") return `${ORIGIN}/shorts/${u.searchParams.get("v")}`;
    return u.href;
  }
}

class Tab {
  constructor(browser) {
    this.b = browser;
    this.sessionStorage = new MemStorage();
    this.entries = [];
    this.index = -1;
    this.docLoads = 0;
    this.appNavs = 0;
    this.page = null;
  }
  get href() { return this.page?.href; }
  get path() { const u = new URL(this.href); return u.pathname + u.search; }
  open(url) { this.loadDocument(url, "push"); }
  loadDocument(url, mode) {
    if (this.docLoads >= MAX_LOADS) return; // a reload loop: stop simulating
    this.docLoads++;
    const page = new Page(this, this.b.serve(url));
    if (mode === "push") { this.entries.splice(this.index + 1); this.entries.push({ url: page.href, page }); this.index++; }
    else this.entries[this.index] = { url: page.href, page };
    if (this.page) this.page.alive = false;
    this.page = page;
    page.start();
  }
  pushSameDoc(url) {
    const href = new URL(url, this.href).href;
    this.entries.splice(this.index + 1);
    this.entries.push({ url: href, page: this.page });
    this.index++;
    this.page.setHref(href);
  }
  replaceSameDoc(url) {
    const href = new URL(url, this.href).href;
    this.entries[this.index] = { url: href, page: this.page };
    this.page.setHref(href);
  }
  back() { this.traverse(-1); }
  forward() { this.traverse(1); }
  traverse(delta) {
    this.index += delta;
    const entry = this.entries[this.index];
    if (entry.page === this.page) {
      this.page.setHref(entry.url);
      this.page.window.dispatchEvent(new Event("popstate"));
      this.page.appNavigate(entry.url, { fromHistory: true });
    } else {
      this.loadDocument(entry.url, "traverse");
    }
  }
  // A click on a Short in YouTube's UI: the app navigates in the page.
  clickShort(id) { this.page.appNavigate(`/shorts/${id}`); }
}

class Page {
  constructor(tab, href) {
    this.tab = tab;
    this.href = href;
    this.initialHref = href;
    this.alive = true;
    this.appReady = false;
    this.earlyNav = false;
    this.observers = [];
    this.document = new EventTarget();
    this.window = new EventTarget();
    this.app = new EventTarget();
    this.app.addEventListener("yt-navigate", (e) => this.onAppNavigate(e));
    Object.assign(this.document, {
      documentElement: {},
      readyState: "loading",
      querySelector: (sel) => (sel === "ytd-app" ? this.app : null),
      querySelectorAll: () => [],
    });
  }
  setHref(url) {
    this.href = new URL(url, this.href).href;
    for (const cb of this.observers) queueMicrotask(() => this.alive && cb([]));
  }
  start() {
    const page = this;
    const tab = this.tab;
    const b = tab.b;
    const clock = b.clock;
    const location = {
      get href() { return page.href; },
      get origin() { return new URL(page.href).origin; },
      get pathname() { return new URL(page.href).pathname; },
      get search() { return new URL(page.href).search; },
      replace(url) {
        if (!page.alive) return;
        page.alive = false;
        const target = new URL(url, page.href).href;
        clock.setTimeout(() => tab.loadDocument(target, "replace"), b.opts.loadDelay);
      },
    };
    const history = {
      pushState: (_s, _t, u) => tab.pushSameDoc(u),
      replaceState: (_s, _t, u) => tab.replaceSameDoc(u),
    };
    Object.assign(this.window, { location, history, sessionStorage: tab.sessionStorage, localStorage: b.localStorage });
    const settings = { ready: Promise.resolve(), loaded: true, get: () => b.opts.enabled, subscribe() { return () => {}; } };
    class FakeMutationObserver { constructor(cb) { this.cb = cb; } observe() { page.observers.push(this.cb); } disconnect() {} }
    const run = new Function(
      "globalThis", "window", "document", "location", "history", "sessionStorage", "localStorage",
      "MutationObserver", "Node", "setTimeout", "clearTimeout", "Date", "CustomEvent", "Event", code,
    );
    run(
      { youtubeHelperSettings: settings }, this.window, this.document, location, history,
      tab.sessionStorage, b.localStorage, FakeMutationObserver, { ELEMENT_NODE: 1 },
      (fn, ms) => clock.setTimeout(() => { if (page.alive) fn(); }, ms),
      (id) => clock.clearTimeout(id), { now: () => clock.now }, CustomEvent, Event,
    );
    // YouTube's app finishes the page's first navigation a little later.
    clock.setTimeout(() => {
      if (!page.alive) return;
      page.appReady = true;
      page.document.readyState = "complete";
      // An in-page navigation sent too early is overwritten by the first one.
      if (page.earlyNav) tab.replaceSameDoc(page.initialHref);
      page.document.dispatchEvent(new Event("yt-navigate-finish"));
    }, b.opts.initDelay);
  }
  onAppNavigate(e) {
    if (!this.alive) return;
    const endpoint = e.detail?.endpoint;
    const url = endpoint?.commandMetadata?.webCommandMetadata?.url;
    if (!url) return;
    const toWatch = !!endpoint.watchEndpoint;
    if (toWatch && this.tab.b.opts.ignoreInPage) return;
    if (!this.appReady) {
      this.earlyNav = true;
      this.document.dispatchEvent(new Event("yt-navigate-start"));
      this.tab.pushSameDoc(url);
      return;
    }
    this.appNavigate(url, { bounce: toWatch && this.tab.b.opts.bounceInPage });
  }
  appNavigate(url, { fromHistory = false, bounce = false } = {}) {
    const clock = this.tab.b.clock;
    this.tab.appNavs++;
    this.document.dispatchEvent(new Event("yt-navigate-start"));
    // Like YouTube, the URL changes a while before yt-navigate-finish.
    const finish = () => clock.setTimeout(() => {
      if (this.alive) this.document.dispatchEvent(new Event("yt-navigate-finish"));
    }, 100);
    clock.setTimeout(() => {
      if (!this.alive) return;
      if (!fromHistory) this.tab.pushSameDoc(url);
      if (!bounce) return finish();
      // The /watch URL shows for a moment before YouTube sends it back.
      clock.setTimeout(() => {
        if (!this.alive) return;
        this.tab.replaceSameDoc(`/shorts/${new URL(url, this.href).searchParams.get("v")}`);
        finish();
      }, 50);
    }, this.tab.b.opts.navDelay);
  }
}

async function openShort(browser, id = A) {
  const tab = browser.newTab();
  tab.open(`/shorts/${id}`);
  await browser.clock.advance(60_000);
  return tab;
}
async function assertSettled(browser, tab) {
  const before = { docLoads: tab.docLoads, appNavs: tab.appNavs, href: tab.href, entries: tab.entries.length };
  await browser.clock.advance(60_000);
  assert.deepEqual(
    { docLoads: tab.docLoads, appNavs: tab.appNavs, href: tab.href, entries: tab.entries.length }, before,
    "the tab kept navigating after it should have settled",
  );
}

test("normal account: a Short opens in the normal player with one reload", async () => {
  const b = new Browser();
  const tab = await openShort(b);
  assert.equal(tab.path, `/watch?v=${A}`);
  assert.equal(tab.docLoads, 2);
  await assertSettled(b, tab);
});

test("normal account: clicking a Short in the page opens the normal player", async () => {
  const b = new Browser();
  const tab = b.newTab();
  tab.open("/");
  await b.clock.advance(5_000);
  tab.clickShort(B);
  await b.clock.advance(60_000);
  assert.equal(tab.path, `/watch?v=${B}`);
  assert.equal(tab.docLoads, 2);
  await assertSettled(b, tab);
});

test("bounced account: no reload loop, the Short ends in the normal player", async () => {
  const b = new Browser({ bounceReload: true });
  const tab = await openShort(b);
  assert.ok(tab.docLoads <= 2, `expected at most 2 page loads, got ${tab.docLoads}`);
  assert.equal(tab.path, `/watch?v=${A}`);
  await assertSettled(b, tab);
});

test("bounced account: a /watch link opened in a new tab ends in the normal player", async () => {
  const b = new Browser({ bounceReload: true });
  const tab = b.newTab();
  tab.open(`/watch?v=${A}`);
  await b.clock.advance(60_000);
  assert.ok(tab.docLoads <= 2, `expected at most 2 page loads, got ${tab.docLoads}`);
  assert.equal(tab.path, `/watch?v=${A}`);
  await assertSettled(b, tab);
});

test("bounced account: a later tab skips the wasted reload", async () => {
  const b = new Browser({ bounceReload: true });
  await openShort(b, A);
  const second = await openShort(b, B);
  assert.equal(second.docLoads, 1);
  assert.equal(second.path, `/watch?v=${B}`);
});

test("bounced account: clicking another Short in the page opens it in the normal player", async () => {
  const b = new Browser({ bounceReload: true });
  const tab = await openShort(b, A);
  const loads = tab.docLoads;
  tab.clickShort(B);
  await b.clock.advance(60_000);
  assert.equal(tab.path, `/watch?v=${B}`);
  assert.equal(tab.docLoads, loads);
  await assertSettled(b, tab);
  tab.clickShort(C);
  await b.clock.advance(60_000);
  assert.equal(tab.path, `/watch?v=${C}`, "the tab stopped converting Shorts");
});

test("bounced account: Back from the normal player stays on the Short instead of bouncing forward", async () => {
  const b = new Browser({ bounceReload: true });
  const tab = await openShort(b, A);
  tab.back();
  await b.clock.advance(30_000);
  assert.equal(tab.path, `/shorts/${A}`);
  await assertSettled(b, tab);
  tab.forward();
  await b.clock.advance(30_000);
  assert.equal(tab.path, `/watch?v=${A}`);
});

test("YouTube also refuses the in-page normal player: the tab stops on the Short", async () => {
  const b = new Browser({ bounceReload: true, bounceInPage: true });
  const tab = await openShort(b);
  assert.equal(tab.path, `/shorts/${A}`);
  assert.ok(tab.docLoads <= 2, `expected at most 2 page loads, got ${tab.docLoads}`);
  assert.ok(tab.appNavs <= 1, `expected at most 1 in-page navigation, got ${tab.appNavs}`);
  await assertSettled(b, tab);
});

test("YouTube ignores the in-page navigation: the tab stops on the Short", async () => {
  const b = new Browser({ bounceReload: true, ignoreInPage: true });
  const tab = await openShort(b);
  assert.equal(tab.path, `/shorts/${A}`);
  assert.ok(tab.docLoads <= 2, `expected at most 2 page loads, got ${tab.docLoads}`);
  await assertSettled(b, tab);
});

test("setting off: Shorts stay in the Shorts player", async () => {
  const b = new Browser({ enabled: 0 });
  const tab = await openShort(b);
  assert.equal(tab.path, `/shorts/${A}`);
  assert.equal(tab.docLoads, 1);
});
