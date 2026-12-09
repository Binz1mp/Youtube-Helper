# Tests

Run all commands from the repository root after `pnpm install`.

## Unit and build tests

```sh
pnpm test
```

- `build.test.mjs` runs the build and checks `dist/` and the store ZIP. It checks that every file the manifest references exists, that the permissions are unchanged, that the bundles are minified without source maps, and that the ZIP holds the files of `dist/` with `manifest.json` at its root.
- `shorts.test.mjs` runs the Shorts conversion against a simulated YouTube tab. The simulation covers full page loads, YouTube's server redirect from `/watch` back to `/shorts/`, in-page navigation, and Back/Forward.

## End-to-end test

`e2e/shorts.e2e.mjs` loads the built extension into Chrome and opens Shorts on the real YouTube site.

```sh
pnpm e2e
```

This builds `dist/` first.

For some accounts and browsers, YouTube redirects a Short's `/watch` URL back to `/shorts/`. When you're signed out, it decides per browser from its cookies. The test therefore keeps two signed-out Chrome profiles in `e2e/.profiles/`: one that YouTube redirects and one that it doesn't. It finds them by trying fresh profiles. If YouTube stops redirecting, the checks that need the redirect are skipped.

- `CHROME_PATH`: the Chrome executable. The default is the standard Windows install path.
- `EXTENSION_PATH`: test another copy of the extension, such as an older version. The default is `dist/`.
- `SHORT_A`, `SHORT_B`: IDs of two public Shorts, if the default ones are removed.
