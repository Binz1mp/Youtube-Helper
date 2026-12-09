# Tests

The extension itself has no build step. These tests are for development only, so leave the `tests` folder out of the ZIP you upload to the Chrome Web Store.

## Simulation tests

`shorts.test.mjs` runs `script_main/function_shortstonormal.js` against a simulated YouTube tab: full page loads, YouTube's server redirect from `/watch` back to `/shorts/`, in-page navigation and Back/Forward. They need Node.js 22 or newer and nothing else.

```sh
node --test "tests/*.test.mjs"
```

From inside `tests`, `npm test` does the same.

## End-to-end test

`e2e/shorts.e2e.mjs` loads the extension into Chrome and opens Shorts on the real YouTube site.

```sh
cd tests
npm install
npm run e2e
```

For some accounts and browsers, YouTube redirects a Short's `/watch` URL back to `/shorts/`. When you're signed out, it decides per browser from its cookies. The test therefore keeps two signed-out Chrome profiles in `e2e/.profiles/`: one that YouTube redirects and one that it doesn't. It finds them by trying fresh profiles. If YouTube stops redirecting, the checks that need the redirect are skipped.

- `CHROME_PATH`: the Chrome executable. The default is the standard Windows install path.
- `EXTENSION_PATH`: test another copy of the extension, such as an older version. The default is this repository.
- `SHORT_A`, `SHORT_B`: IDs of two public Shorts, if the default ones are removed.
