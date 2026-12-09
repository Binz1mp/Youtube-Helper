// End-to-end check of Shorts conversion in real Chrome against real YouTube.
//
// For some accounts and browsers YouTube redirects a Short's /watch URL back to
// /shorts/. Signed out, it decides per browser by its cookies, so this test keeps
// two signed-out Chrome profiles in .profiles/: one YouTube bounces ("bounced")
// and one it doesn't ("normal"). It finds them by trying fresh profiles, and each
// check runs on a copy so the saved cookies stay the same.
//
// Usage: pnpm e2e (builds dist/ first)
// Environment: CHROME_PATH, EXTENSION_PATH (another copy of the extension; the
// default is dist/), SHORT_A and SHORT_B (IDs of two public Shorts)
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(process.env.EXTENSION_PATH || path.join(here, "../../dist"));
const PROFILES = path.join(here, ".profiles");
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const A = process.env.SHORT_A || "zm7tGrK-bsk";
const B = process.env.SHORT_B || "0WKTkRNz7lk";
const PROFILE_ATTEMPTS = 12;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const watchRe = (id) => new RegExp(`/watch\\?v=${id}`);
const shortsRe = (id) => new RegExp(`/shorts/${id}`);
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${detail}`);
}
function skip(name, reason) {
  results.push({ name, ok: true, skipped: true });
  console.log(`SKIP  ${name}  ${reason}`);
}

// YouTube only runs its experiment for a normal browser user agent, and headless
// Chrome reports itself as HeadlessChrome.
async function detectUserAgent() {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  try {
    return (await browser.userAgent()).replace("HeadlessChrome", "Chrome");
  } finally {
    await browser.close();
  }
}
const USER_AGENT = await detectUserAgent();

function launch(profileDir, extension = true) {
  return puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: profileDir,
    pipe: true,
    enableExtensions: extension ? [EXTENSION] : false,
    args: [`--user-agent=${USER_AGENT}`, "--mute-audio"],
  });
}

async function bounces(profileDir) {
  const browser = await launch(profileDir, false);
  try {
    const page = await browser.newPage();
    await page.goto(`https://www.youtube.com/watch?v=${A}`, { waitUntil: "domcontentloaded", timeout: 30000 });
    return page.url().includes("/shorts/");
  } finally {
    await browser.close();
  }
}

async function ensureProfiles() {
  fs.mkdirSync(PROFILES, { recursive: true });
  const found = {};
  for (const [name, bounced] of [["bounced", true], ["normal", false]]) {
    const dir = path.join(PROFILES, name);
    if (!fs.existsSync(dir)) continue;
    if ((await bounces(dir)) === bounced) found[name] = dir;
    else fs.rmSync(dir, { recursive: true, force: true });
  }
  for (let i = 0; i < PROFILE_ATTEMPTS && !(found.bounced && found.normal); i++) {
    const dir = path.join(PROFILES, `new-${Date.now()}`);
    const name = (await bounces(dir)) ? "bounced" : "normal";
    if (found[name]) {
      fs.rmSync(dir, { recursive: true, force: true });
      continue;
    }
    found[name] = path.join(PROFILES, name);
    fs.renameSync(dir, found[name]);
  }
  return found;
}

async function withCopy(label, profileDir, fn) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "youtube-helper-e2e-"));
  fs.cpSync(profileDir, work, { recursive: true });
  const browser = await launch(work);
  try {
    await fn(browser);
  } catch (error) {
    // A tab that keeps reloading destroys the page under the test.
    check(`${label}: finished without an error`, false, String(error.message || error).split("\n")[0]);
  } finally {
    await browser.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Counts pages that loaded in the tab, not the redirect hops on the way.
function countLoads(page) {
  const counter = { loads: 0 };
  page.on("response", (response) => {
    const request = response.request();
    if (!request.isNavigationRequest() || response.frame() !== page.mainFrame() || request.resourceType() !== "document") return;
    if (response.status() < 300 || response.status() >= 400) counter.loads++;
  });
  page.on("pageerror", (error) => console.log(`      page error: ${String(error).slice(0, 200)}`));
  return counter;
}
async function open(browser, url) {
  const page = await browser.newPage();
  const counter = countLoads(page);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  // Installing the extension opens the update notes in front, and a hidden tab
  // doesn't run animation frames.
  await page.bringToFront();
  return { page, counter };
}
async function waitFor(page, re, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    if (re.test(page.url())) return true;
  }
  return false;
}
async function stays(page, re, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    if (!re.test(page.url())) return false;
  }
  return true;
}
const settlesOn = async (page, re) => (await waitFor(page, re, 15000)) && (await stays(page, re, 3000));

async function checkNormalProfile(profile) {
  await withCopy("normal", profile, async (browser) => {
    const { page, counter } = await open(browser, `https://www.youtube.com/shorts/${A}`);
    const ok = await settlesOn(page, watchRe(A));
    check("normal: a Short opens in the regular player with one reload", ok && counter.loads === 2, `loads=${counter.loads} url=${page.url()}`);
    let buttons = 0;
    for (let i = 0; i < 100 && !buttons; i++, await sleep(150)) {
      buttons = await page.evaluate(() => document.querySelectorAll("#youtube-helper-actions button").length).catch(() => 0);
    }
    check("normal: the viewing tools still load next to the document_start script", buttons > 0, `buttons=${buttons}`);
    // The inline copies forward clicks to these original buttons.
    const related = "#youtube-helper-actions .related_collapse_button";
    const relatedIs = (hidden) => page.waitForFunction((selector, hidden) => {
      const isHidden = Boolean(document.querySelector("ytd-watch-flexy #related.yh-related-hidden"));
      return isHidden === hidden && document.querySelector(selector)?.getAttribute("aria-pressed") === String(hidden);
    }, { timeout: 10000 }, related, hidden).then(() => true, () => false);
    const clickRelated = () => page.evaluate((selector) => document.querySelector(selector).click(), related);
    const enabled = await page.waitForFunction((selector) => document.querySelector(selector)?.disabled === false,
      { timeout: 15000 }, related).then(() => true, () => false);
    let hiddenAfterClick = false;
    let shownAfterSecondClick = false;
    if (enabled) {
      await clickRelated();
      hiddenAfterClick = await relatedIs(true);
      await clickRelated();
      shownAfterSecondClick = await relatedIs(false);
    }
    check("toolbar: 관련 영상 버튼이 설정을 저장하고 화면에 반영한다", enabled && hiddenAfterClick && shownAfterSecondClick,
      `enabled=${enabled} hidden=${hiddenAfterClick} shownAgain=${shownAfterSecondClick}`);
    // Loading the extension counts as an install, so the background opens the update notes.
    const pages = (await browser.pages()).map((tab) => tab.url());
    check("install: 업데이트 노트 탭이 열린다", pages.some((url) => /\/updatenote\/update_(en|ko)\.html$/.test(url)), pages.join(" "));
  });
}

// Runs in its own browser because it changes settings. The YouTube tab is open
// before the popup changes anything: each content bundle keeps its own copy of
// the settings and must follow the change without a reload.
async function checkPopup(profile) {
  await withCopy("popup", profile, async (browser) => {
    const worker = await browser.waitForTarget(
      (target) => target.type() === "service_worker" && target.url().startsWith("chrome-extension://"), { timeout: 10000 });
    const { page: youtube } = await open(browser, `https://www.youtube.com/watch?v=${A}`);
    // The YouTube tab goes to the background below, where animation frames stop, so poll on a timer.
    const youtubeIs = (fn, ...args) => youtube.waitForFunction(fn, { timeout: 15000, polling: 100 }, ...args).then(() => true, () => false);
    await youtubeIs(() => document.querySelector("#youtube-helper-actions .related_collapse_button")?.disabled === false);
    // content-start converts Shorts links; turning the setting off has to restore them.
    await youtube.evaluate((id) => {
      const link = document.createElement("a");
      link.id = "yh-e2e-short-link";
      link.href = `/shorts/${id}`;
      document.body.append(link);
    }, A);
    const converted = await youtubeIs((id) => document.querySelector("#yh-e2e-short-link")?.getAttribute("href")?.includes(`/watch?v=${id}`), A);

    const popup = await browser.newPage();
    await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`, { waitUntil: "domcontentloaded" });
    await popup.waitForFunction(() => document.querySelector("#shorts-as-videos")?.disabled === false, { timeout: 10000 });
    const state = await popup.evaluate(() => ({
      label: document.querySelector("#shorts-label")?.textContent?.trim() ?? "",
      checked: document.querySelector("#shorts-as-videos")?.checked,
    }));
    // Saving disables a switch until the value is written.
    const toggle = async (selector, checked) => {
      await popup.evaluate((selector) => document.querySelector(selector).click(), selector);
      await popup.waitForFunction((selector, checked) => {
        const input = document.querySelector(selector);
        return input.disabled === false && input.checked === checked;
      }, { timeout: 10000 }, selector, checked);
    };

    await toggle("#shorts-as-videos", false);
    const restored = await youtubeIs((id) => document.querySelector("#yh-e2e-short-link")?.getAttribute("href") === `/shorts/${id}`, A);
    check("popup: 열린 YouTube 탭의 Shorts 링크 변환이 바로 꺼진다 (content-start)", state.label !== "" && state.checked === true && converted && restored,
      `label="${state.label}" checkedBefore=${state.checked} converted=${converted} restored=${restored}`);

    await toggle("#hide-related", true);
    const hidden = await youtubeIs(() => Boolean(document.querySelector("ytd-watch-flexy #related.yh-related-hidden")));
    check("popup: 열린 YouTube 탭에 관련 영상 숨기기가 바로 반영된다 (content-main)", hidden, `hidden=${hidden}`);

    const { page } = await open(browser, `https://www.youtube.com/shorts/${A}`);
    const stayed = await stays(page, shortsRe(A), 6000);
    check("popup: Shorts 변환을 끈 뒤 새로 연 Shorts는 Shorts 플레이어에 남는다", stayed, `url=${page.url()}`);
  });
}

async function checkBouncedProfile(profile) {
  await withCopy("bounced", profile, async (browser) => {
    const { page, counter } = await open(browser, `https://www.youtube.com/shorts/${A}`);
    const ended = await settlesOn(page, watchRe(A)) && counter.loads <= 2;
    check("bounced: a Short ends in the regular player without a reload loop", ended, `loads=${counter.loads} url=${page.url()}`);
    if (!ended) return; // The rest starts from the regular player.

    await page.evaluate(() => history.back());
    await sleep(500);
    check("bounced: Back shows the Short and stays there", await stays(page, shortsRe(A), 6000), `url=${page.url()}`);
    await page.evaluate(() => history.forward());
    check("bounced: Forward returns to the regular player", await waitFor(page, watchRe(A), 8000), `url=${page.url()}`);

    const before = counter.loads;
    // What a click on a Short thumbnail sends to YouTube's app.
    await page.evaluate((id) => {
      document.querySelector("ytd-app").dispatchEvent(new CustomEvent("yt-navigate", {
        bubbles: true,
        composed: true,
        detail: {
          endpoint: {
            commandMetadata: { webCommandMetadata: { url: `/shorts/${id}`, webPageType: "WEB_PAGE_TYPE_SHORTS", rootVe: 37414 } },
            reelWatchEndpoint: { videoId: id },
          },
        },
      }));
    }, B);
    const okB = await settlesOn(page, watchRe(B));
    const playing = await page.evaluate(() => document.querySelector("#movie_player")?.getVideoData?.().video_id ?? null).catch(() => null);
    check("bounced: a Short clicked in the page plays in the regular player without a reload", okB && counter.loads === before && playing === B, `loads +${counter.loads - before} player=${playing}`);

    const second = await open(browser, `https://www.youtube.com/shorts/${A}`);
    check("bounced: a second tab skips the reload YouTube would bounce", await settlesOn(second.page, watchRe(A)) && second.counter.loads === 1, `loads=${second.counter.loads}`);
  });
  await withCopy("bounced /watch link", profile, async (browser) => {
    const { page, counter } = await open(browser, `https://www.youtube.com/watch?v=${A}`);
    check("bounced: a /watch link opened in a new browser ends in the regular player", await settlesOn(page, watchRe(A)) && counter.loads <= 2, `loads=${counter.loads} url=${page.url()}`);
  });
}

const profiles = await ensureProfiles();
if (profiles.normal) {
  await checkNormalProfile(profiles.normal);
  await checkPopup(profiles.normal);
} else skip("normal profile checks", `no profile YouTube leaves alone in ${PROFILE_ATTEMPTS} tries`);
if (profiles.bounced) await checkBouncedProfile(profiles.bounced);
else skip("bounced profile checks", `YouTube bounced none of ${PROFILE_ATTEMPTS} fresh profiles; it may have ended the experiment`);

const failed = results.filter((result) => !result.ok).length;
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exitCode = failed ? 1 : 0;
