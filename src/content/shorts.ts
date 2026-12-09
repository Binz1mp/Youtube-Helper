// Opens Shorts in the regular player.
//
// For some accounts and browsers YouTube answers a full page load of a Short's
// /watch URL with a redirect back to /shorts/, so reloading again would loop.
// A tab where that happened opens Shorts with an in-page navigation instead, the
// way a click on a video does. If YouTube refuses that too, the tab stops trying.
import type { Settings } from "../shared/settings";

export type ShortsSettings = Pick<Settings, "ready" | "get" | "subscribe">;

type Mode = "reload" | "inPage" | "off";
type Via = "reload" | "inPage";
interface Attempt {
  videoId: string;
  via: Via;
  at: number;
}

const ATTEMPT_KEY = "youtubeHelper:shortsAttempt";
const MODE_KEY = "youtubeHelper:shortsMode";
const BOUNCED_KEY = "youtubeHelper:shortsBouncedAt";
const BOUNCE_WINDOW_MS = 15000;
const BOUNCED_MEMORY_MS = 24 * 60 * 60 * 1000;
const WATCH_ROOT_VE = 3832;

export function startShorts(settings: ShortsSettings): void {
  let enabled = false;
  let ready = false;
  let redirecting = false;
  let oldHref = location.href;
  let appReady = false;
  let navigating = false;
  let historyHref: string | null = null;
  const convertedLinks = new WeakMap<Element, { original: string; converted: string }>();
  const fallbackStore = new Map<string, string>();

  function shortsId(href: string | null): string | null {
    if (!href) return null;
    let url: URL;
    try { url = new URL(href, location.href); } catch { return null; }
    if (url.origin !== location.origin) return null;
    return /^\/shorts\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  function watchUrl(href: string | null): string | null {
    const videoId = shortsId(href);
    if (!href || !videoId) return null;
    const url = new URL(href, location.href);
    url.pathname = "/watch";
    url.searchParams.set("v", videoId);
    return url.href;
  }
  function readStore(local: boolean, key: string): string | null {
    try { return (local ? localStorage : sessionStorage).getItem(key); }
    catch { return fallbackStore.get(key) ?? null; }
  }
  function writeStore(local: boolean, key: string, value: string | null): void {
    try {
      const store = local ? localStorage : sessionStorage;
      if (value === null) store.removeItem(key);
      else store.setItem(key, value);
    } catch {
      if (value === null) fallbackStore.delete(key);
      else fallbackStore.set(key, value);
    }
  }
  // The tab's mode. A bounce seen in the last day starts new tabs in-page.
  function mode(): Mode {
    const tabMode = readStore(false, MODE_KEY);
    if (tabMode) return tabMode === "inPage" || tabMode === "reload" ? tabMode : "off";
    const bouncedAt = Number(readStore(true, BOUNCED_KEY));
    return bouncedAt && Date.now() - bouncedAt < BOUNCED_MEMORY_MS ? "inPage" : "reload";
  }
  function recordAttempt(videoId: string, via: Via): void {
    const attempt: Attempt = { videoId, via, at: Date.now() };
    writeStore(false, ATTEMPT_KEY, JSON.stringify(attempt));
  }
  function readAttempt(): Attempt | null {
    try { return JSON.parse(readStore(false, ATTEMPT_KEY) ?? "null") as Attempt | null; } catch { return null; }
  }
  function justTried(videoId: string, via: Via): boolean {
    const attempt = readAttempt();
    return attempt?.videoId === videoId && attempt.via === via && Math.abs(Date.now() - attempt.at) < BOUNCE_WINDOW_MS;
  }
  function settleAttempt(): void {
    const attempt = readAttempt();
    if (!attempt) return;
    writeStore(false, ATTEMPT_KEY, null);
    const url = new URL(location.href);
    // A full page load of /watch worked, so YouTube no longer bounces this browser.
    if (attempt.via === "reload" && url.pathname === "/watch" && url.searchParams.get("v") === attempt.videoId) {
      writeStore(true, BOUNCED_KEY, null);
    }
  }
  function giveUp(): void {
    writeStore(false, MODE_KEY, "off");
    writeStore(false, ATTEMPT_KEY, null);
  }
  function navigateInPage(videoId: string, target: URL): void {
    // YouTube's app overwrites a navigation sent before its own first one finishes,
    // and opening a Short the user went back to would undo their Back.
    if (!appReady || navigating || location.href === historyHref) return;
    const app = document.querySelector("ytd-app");
    // Landing here again right after an in-page attempt means YouTube refused it too.
    if (!app || justTried(videoId, "inPage")) {
      giveUp();
      return;
    }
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
  function updateLink(link: Element): void {
    const href = link.getAttribute("href");
    const previous = convertedLinks.get(link);
    if (previous && href !== previous.converted) convertedLinks.delete(link);
    if (!enabled) {
      if (previous && href === previous.converted) link.setAttribute("href", previous.original);
      convertedLinks.delete(link);
      return;
    }
    const converted = watchUrl(href);
    if (!href || !converted) return;
    convertedLinks.set(link, { original: href, converted });
    link.setAttribute("href", converted);
  }
  function updateLinks(root: Element | Document): void {
    if ("matches" in root && root.matches("a[href]")) updateLink(root);
    root.querySelectorAll("a[href]").forEach(updateLink);
  }
  function redirect(): void {
    if (!ready || !enabled || redirecting) return;
    const videoId = shortsId(location.href);
    const target = watchUrl(location.href);
    if (!videoId || !target) {
      if (!navigating) settleAttempt();
      return;
    }
    let current = mode();
    if (current === "reload" && justTried(videoId, "reload")) {
      // YouTube sent the regular player back here before the page even loaded.
      current = "inPage";
      writeStore(false, MODE_KEY, current);
      writeStore(true, BOUNCED_KEY, String(Date.now()));
    }
    if (current === "inPage") {
      navigateInPage(videoId, new URL(target));
    } else if (current === "reload") {
      recordAttempt(videoId, "reload");
      redirecting = true;
      location.replace(target);
    }
  }
  function navigationChanged(): void {
    oldHref = location.href;
    if (location.href !== historyHref) historyHref = null;
    redirect();
  }
  function applySetting(value: number): void {
    enabled = value !== 0;
    ready = true;
    updateLinks(document);
    redirect();
  }

  const observer = new MutationObserver((mutations) => {
    if (!ready) return;
    if (oldHref !== location.href) navigationChanged();
    const roots = new Set<Element>();
    for (const mutation of mutations) {
      // The attribute filter below only reports href changes, which happen on elements.
      if (mutation.type === "attributes") roots.add(mutation.target as Element);
      else for (const node of mutation.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) roots.add(node as Element);
      }
    }
    for (const root of roots) updateLinks(root);
  });
  // This runs at document_start, before <html> may exist.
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
  function beforeLinkActivation(event: Event): void {
    if (!ready || !enabled) return;
    const link = (event.target as Element | null)?.closest?.("a[href]");
    if (link) updateLink(link);
  }
  document.addEventListener("pointerdown", beforeLinkActivation, { capture: true, passive: true });
  document.addEventListener("click", beforeLinkActivation, { capture: true });

  settings.subscribe((keys) => {
    if (ready && keys.includes("shortsAsVideos")) applySetting(settings.get("shortsAsVideos"));
  });
  settings.ready.then(() => applySetting(settings.get("shortsAsVideos")));
}
