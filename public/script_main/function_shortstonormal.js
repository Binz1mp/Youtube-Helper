(() => {
  const settings = globalThis.youtubeHelperSettings;
  // For some accounts and browsers YouTube answers a full page load of a Short's
  // /watch URL with a redirect back to /shorts/, so reloading again would loop.
  // A tab where that happened opens Shorts with an in-page navigation instead, the
  // way a click on a video does. If YouTube refuses that too, the tab stops trying.
  const ATTEMPT_KEY = "youtubeHelper:shortsAttempt";
  const MODE_KEY = "youtubeHelper:shortsMode";
  const BOUNCED_KEY = "youtubeHelper:shortsBouncedAt";
  const BOUNCE_WINDOW_MS = 15000;
  const BOUNCED_MEMORY_MS = 24 * 60 * 60 * 1000;
  const WATCH_ROOT_VE = 3832;
  let enabled = false;
  let ready = false;
  let redirecting = false;
  let oldHref = location.href;
  let appReady = false;
  let navigating = false;
  let historyHref = null;
  const convertedLinks = new WeakMap();
  const fallbackStore = new Map();

  function shortsId(href) {
    if (!href) return null;
    let url;
    try { url = new URL(href, location.href); } catch { return null; }
    if (url.origin !== location.origin) return null;
    return /^\/shorts\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  function watchUrl(href) {
    const videoId = shortsId(href);
    if (!videoId) return null;
    const url = new URL(href, location.href);
    url.pathname = "/watch";
    url.searchParams.set("v", videoId);
    return url.href;
  }
  function readStore(local, key) {
    try { return (local ? localStorage : sessionStorage).getItem(key); }
    catch { return fallbackStore.get(key) ?? null; }
  }
  function writeStore(local, key, value) {
    try {
      const store = local ? localStorage : sessionStorage;
      if (value === null) store.removeItem(key);
      else store.setItem(key, value);
    } catch {
      if (value === null) fallbackStore.delete(key);
      else fallbackStore.set(key, value);
    }
  }
  // "reload", "inPage" or "off" for this tab. A bounce seen in the last day starts new tabs in-page.
  function mode() {
    const tabMode = readStore(false, MODE_KEY);
    if (tabMode) return tabMode;
    const bouncedAt = Number(readStore(true, BOUNCED_KEY));
    return bouncedAt && Date.now() - bouncedAt < BOUNCED_MEMORY_MS ? "inPage" : "reload";
  }
  function recordAttempt(videoId, via) {
    writeStore(false, ATTEMPT_KEY, JSON.stringify({ videoId, via, at: Date.now() }));
  }
  function readAttempt() {
    try { return JSON.parse(readStore(false, ATTEMPT_KEY)); } catch { return null; }
  }
  function justTried(videoId, via) {
    const attempt = readAttempt();
    return attempt?.videoId === videoId && attempt.via === via && Math.abs(Date.now() - attempt.at) < BOUNCE_WINDOW_MS;
  }
  function settleAttempt() {
    const attempt = readAttempt();
    if (!attempt) return;
    writeStore(false, ATTEMPT_KEY, null);
    const url = new URL(location.href);
    // A full page load of /watch worked, so YouTube no longer bounces this browser.
    if (attempt.via === "reload" && url.pathname === "/watch" && url.searchParams.get("v") === attempt.videoId) {
      writeStore(true, BOUNCED_KEY, null);
    }
  }
  function giveUp() {
    writeStore(false, MODE_KEY, "off");
    writeStore(false, ATTEMPT_KEY, null);
  }
  function navigateInPage(videoId) {
    // YouTube's app overwrites a navigation sent before its own first one finishes,
    // and opening a Short the user went back to would undo their Back.
    if (!appReady || navigating || location.href === historyHref) return;
    const app = document.querySelector("ytd-app");
    // Landing here again right after an in-page attempt means YouTube refused it too.
    if (!app || justTried(videoId, "inPage")) {
      giveUp();
      return;
    }
    const target = new URL(watchUrl(location.href));
    recordAttempt(videoId, "inPage");
    app.dispatchEvent(new CustomEvent("yt-navigate", {
      bubbles: true,
      composed: true,
      detail: {
        endpoint: {
          commandMetadata: {
            webCommandMetadata: { url: target.pathname + target.search, webPageType: "WEB_PAGE_TYPE_WATCH", rootVe: WATCH_ROOT_VE },
          },
          watchEndpoint: { videoId },
        },
      },
    }));
  }
  function updateLink(link) {
    const href = link.getAttribute("href");
    const previous = convertedLinks.get(link);
    if (previous && href !== previous.converted) convertedLinks.delete(link);
    if (!enabled) {
      if (previous && href === previous.converted) link.setAttribute("href", previous.original);
      convertedLinks.delete(link);
      return;
    }
    const converted = watchUrl(href);
    if (!converted) return;
    convertedLinks.set(link, { original: href, converted });
    link.setAttribute("href", converted);
  }
  function updateLinks(root) {
    if (root.matches?.("a[href]")) updateLink(root);
    root.querySelectorAll?.("a[href]").forEach(updateLink);
  }
  function redirect() {
    if (!ready || !enabled || redirecting) return;
    const videoId = shortsId(location.href);
    if (!videoId) {
      if (!navigating) settleAttempt();
      return;
    }
    let current = mode();
    if (current === "reload" && justTried(videoId, "reload")) {
      // YouTube sent the normal player back here before the page even loaded.
      current = "inPage";
      writeStore(false, MODE_KEY, current);
      writeStore(true, BOUNCED_KEY, String(Date.now()));
    }
    if (current === "inPage") {
      navigateInPage(videoId);
    } else if (current === "reload") {
      recordAttempt(videoId, "reload");
      redirecting = true;
      location.replace(watchUrl(location.href));
    }
  }
  function navigationChanged() {
    oldHref = location.href;
    if (location.href !== historyHref) historyHref = null;
    redirect();
  }
  function applySetting(value) {
    enabled = value !== 0 && value !== false;
    ready = true;
    updateLinks(document);
    redirect();
  }

  const observer = new MutationObserver((mutations) => {
    if (!ready) return;
    if (oldHref !== location.href) navigationChanged();
    const roots = new Set();
    for (const mutation of mutations) {
      if (mutation.type === "attributes") roots.add(mutation.target);
      else for (const node of mutation.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) roots.add(node);
      }
    }
    for (const root of roots) updateLinks(root);
  });
  // This script runs at document_start, before <html> may exist.
  observer.observe(document, {
    subtree: true, childList: true, attributes: true, attributeFilter: ["href"],
  });
  document.addEventListener("yt-navigate-start", () => { navigating = true; });
  document.addEventListener("yt-navigate-finish", () => {
    navigating = false;
    appReady = true;
    navigationChanged();
  });
  document.addEventListener("yt-page-data-updated", navigationChanged);
  window.addEventListener("popstate", () => {
    historyHref = location.href;
    navigationChanged();
  });
  function beforeLinkActivation(event) {
    if (!ready || !enabled) return;
    const link = event.target.closest?.("a[href]");
    if (link) updateLink(link);
  }
  document.addEventListener("pointerdown", beforeLinkActivation, { capture: true, passive: true });
  document.addEventListener("click", beforeLinkActivation, { capture: true });

  settings.subscribe((keys) => {
    if (ready && keys.includes("shortsAsVideos")) applySetting(settings.get("shortsAsVideos"));
  });
  settings.ready.then(() => applySetting(settings.get("shortsAsVideos")));
})();
