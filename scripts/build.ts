// Builds the extension: dist/ is the unpacked extension, release/ holds the
// Chrome Web Store zip. `pnpm build` type-checks first, then runs this file.
import { build } from "esbuild";
import { zipSync } from "fflate";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const publicDir = path.join(root, "public");
const dist = path.join(root, "dist");
const release = path.join(root, "release");

// dist file -> entry point. Every bundle is an IIFE: content scripts can't be ES modules.
const ENTRIES: Record<string, string> = {
  "background.js": "src/background.ts",
  "popup.js": "src/popup/popup.ts",
  "content-start.js": "src/content/start.ts",
  "content-main.js": "src/content/main.ts",
};

function listFiles(dir: string, base = dir): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full, base));
    else files.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return files.sort();
}

fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(publicDir, dist, { recursive: true });

await build({
  entryPoints: Object.entries(ENTRIES).map(([out, entry]) => ({
    in: path.join(root, entry),
    out: out.replace(/\.js$/, ""),
  })),
  outdir: dist,
  bundle: true,
  // Minify only: the Chrome Web Store allows minified code but not obfuscation.
  minify: true,
  format: "iife",
  target: "chrome120",
  sourcemap: false,
  legalComments: "none",
  logLevel: "warning",
});

const manifest = JSON.parse(fs.readFileSync(path.join(dist, "manifest.json"), "utf8")) as { version: string };
const files: Record<string, Uint8Array> = {};
for (const file of listFiles(dist)) files[file] = fs.readFileSync(path.join(dist, file));
fs.mkdirSync(release, { recursive: true });
const zipPath = path.join(release, `youtube-helper-${manifest.version}.zip`);
fs.writeFileSync(zipPath, zipSync(files, { level: 9 }));
console.log(`Built dist/ and release/${path.basename(zipPath)}`);
