// Checks for the build pipeline: runs scripts/build.ts once, then inspects
// dist/ (the unpacked extension) and the store zip in release/.
// Usage: pnpm test
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function listFiles(dir, base = dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full, base));
    else files.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return files.sort();
}
function manifestReferences(manifest) {
  const refs = [];
  for (const script of manifest.content_scripts ?? []) refs.push(...(script.js ?? []), ...(script.css ?? []));
  if (manifest.background?.service_worker) refs.push(manifest.background.service_worker);
  for (const resource of manifest.web_accessible_resources ?? []) refs.push(...resource.resources);
  refs.push(...Object.values(manifest.icons ?? {}), ...Object.values(manifest.action?.default_icon ?? {}));
  if (manifest.action?.default_popup) refs.push(manifest.action.default_popup);
  if (manifest.default_locale) refs.push(`_locales/${manifest.default_locale}/messages.json`);
  return refs.map((ref) => ref.replace(/^\//, ""));
}
function htmlReferences(file) {
  const html = fs.readFileSync(file, "utf8");
  return [...html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+)"/g)].map((match) => match[1]);
}

let manifest;
before(() => {
  execFileSync(process.execPath, [path.join(root, "scripts", "build.ts")], { cwd: root, stdio: "pipe" });
  manifest = readJson(path.join(dist, "manifest.json"));
});

test("dist에 manifest와 manifest가 참조하는 모든 파일이 있다", () => {
  const refs = [...manifestReferences(manifest), ...htmlReferences(path.join(dist, "popup.html"))];
  const missing = refs.filter((ref) => !fs.existsSync(path.join(dist, ref)));
  assert.deepEqual(missing, []);
});

test("manifest 권한과 matches가 v2.0.3과 같다", () => {
  assert.deepEqual(manifest.permissions, ["storage"]);
  for (const script of manifest.content_scripts) assert.deepEqual(script.matches, ["https://www.youtube.com/*"]);
  assert.equal(manifest.host_permissions, undefined);
});

test("번들은 minify되고 source map이 없다", () => {
  const background = fs.readFileSync(path.join(dist, "background.js"), "utf8");
  assert.ok(background.trim().split("\n").length <= 2, "background.js is not minified");
  assert.doesNotMatch(background, /sourceMappingURL/);
  assert.deepEqual(listFiles(dist).filter((file) => file.endsWith(".map")), []);
});

test("Shorts 번들이 document_start에서 실행된다", () => {
  const [first] = manifest.content_scripts;
  assert.deepEqual(first.js, ["content-start.js"]);
  assert.equal(first.run_at, "document_start");
});

test("dist에는 번들 4개만 스크립트로 들어간다", () => {
  const scripts = listFiles(dist).filter((file) => file.endsWith(".js"));
  assert.deepEqual(scripts, ["background.js", "content-main.js", "content-start.js", "popup.js"]);
  assert.deepEqual(manifest.content_scripts.map((script) => script.js), [["content-start.js"], ["content-main.js"]]);
});

test("popup.html은 팝업 번들 하나만 불러온다", () => {
  const html = fs.readFileSync(path.join(dist, "popup.html"), "utf8");
  const scripts = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(scripts, ["popup.js"]);
});

test("스토어 zip 루트에 manifest.json이 있고 dist 파일만 담긴다", () => {
  const { version } = readJson(path.join(root, "public", "manifest.json"));
  const zipPath = path.join(root, "release", `youtube-helper-${version}.zip`);
  const entries = Object.keys(unzipSync(fs.readFileSync(zipPath))).filter((name) => !name.endsWith("/")).sort();
  assert.deepEqual(entries, listFiles(dist));
  assert.ok(entries.includes("manifest.json"));
});
