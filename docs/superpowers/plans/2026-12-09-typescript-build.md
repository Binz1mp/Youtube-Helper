# TypeScript 전환과 빌드 파이프라인 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**목표:** 확장 코드를 TypeScript로 옮기고, `pnpm build` 한 번으로 minify된 `dist/`와 스토어용 zip을 만듭니다. 사용자가 보는 동작은 v2.0.3과 같게 유지합니다.

**구조:**
- 정적 파일은 `public/`에 두고 그대로 `dist/`로 복사합니다. TS는 `src/`에 두고 esbuild가 IIFE 번들 4개로 묶습니다.
- 1번 작업에서 기존 JS도 일단 `public/`으로 옮겨 `dist/`가 처음부터 동작하는 확장이 되게 합니다.
- 이후 작업마다 JS 몇 개를 TS 번들로 바꾸고, 작업이 끝날 때마다 E2E로 확인합니다.

**기술:** TypeScript (strict), esbuild, pnpm 11.1.2, Node 24 (타입 제거 기능으로 `.ts`를 직접 실행), fflate, puppeteer-core, `node:test`

**설계 문서:** [docs/superpowers/specs/2026-12-09-typescript-build-design.md](../specs/2026-12-09-typescript-build-design.md)

## 공통 제약

- Node `>=22.18` (`engines`), pnpm `11.1.2` (`packageManager`), Chrome Manifest V3
- manifest `permissions`는 `["storage"]` 그대로, 모든 `content_scripts.matches`는 `["https://www.youtube.com/*"]`, `host_permissions` 없음
- 저장 키는 바꾸지 않습니다.
  - `chrome.storage.local`: `hideRelated`, `wideLayout`, `pinPlayer`, `autoMiniPlayer`, `fabVisible`, `shortsAsVideos`, `captionScale`
  - 예전 `localStorage`: `related_display`, `right_blank_display`, `Hovering_status`, `caption_scale`
  - Shorts: `youtubeHelper:shortsAttempt`, `youtubeHelper:shortsMode`, `youtubeHelper:shortsBouncedAt`
- `dist/` 안의 경로 유지: `sfx/popcat.mp3`, `updatenote/update_ko.html`, `updatenote/update_en.html`, `_locales/`, `images/`, `css_main/style-injector.css`
- esbuild 옵션: `bundle`, `minify`, `format: "iife"`, `target: "chrome120"`, `sourcemap: false`, `legalComments: "none"`. 난독화는 금지입니다.
- Shorts 번들은 `document_start`에서, 나머지 콘텐츠 번들은 `document_idle`에서 실행합니다.
- TypeScript는 `strict`이고 `any`는 쓰지 않습니다. YouTube 요소는 실제로 쓰는 멤버만 좁게 선언합니다.
- v2.0.3과 동작이 같아야 합니다. `strict`가 드러낸 버그는 고치지 않고 기록해서 마지막에 보고합니다.
- 커밋할 때는 `git add <경로>`로 파일을 명시합니다. `REPORT.md`는 절대 커밋하지 않습니다.
- 커밋 메시지는 한국어 `type: 설명` 형식이고, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`을 붙입니다.

## 리뷰 중점

1. **2.0.3에서 업데이트한 사용자가 설정을 그대로 유지하는가:** 저장된 값이 기본값보다 우선하고, 예전 `localStorage` 키도 옮겨져야 합니다. → 2번 작업 `tests/settings.test.mjs`
2. **팝업에서 바꾼 설정이 열린 YouTube 탭에 반영되는가:** 콘텐츠 쪽 설정 객체가 둘로 나뉘어도, Shorts 변환을 끄면 Shorts가 그대로 남아야 합니다. → 2번 작업 E2E 팝업 검사
3. **툴바 버튼이 설정을 저장하고 화면에 반영하는가:** 모듈 연결과 minify 뒤에도 관련 영상 숨기기 버튼이 동작해야 합니다. → 4번 작업 E2E 툴바 검사
4. **스토어 zip이 올바른가:** 루트에 `manifest.json`이 있고, `dist/` 밖의 파일이나 source map이 들어가지 않아야 합니다. → 1번 작업 `tests/build.test.mjs`
5. **설치·업데이트 때 업데이트 노트 탭이 열리는가:** `background` 번들을 확인합니다. → 1번 작업 E2E

---

### Task 1: 빌드 도구, `public/` 이동, `background.ts`

**파일:**
- 생성: `package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `scripts/tsconfig.json`, `scripts/build.ts`, `src/background.ts`, `tests/build.test.mjs`, `.gitignore`
- 이동 (`git mv` → `public/`): `manifest.json`, `popup.html`, `popup.css`, `popup.js`, `settings.js`, `_locales/`, `images/`, `sfx/`, `updatenote/`, `css_main/`, `script_main/`
- 삭제: `background.js`, `html_main/`, `script_main/function_makeitless.js`(manifest 항목도 함께), `tests/package.json`, `tests/package-lock.json`, `tests/.gitignore`
- 수정: `tests/e2e/shorts.e2e.mjs`, `tests/shorts.test.mjs`(`SCRIPT` 기본값을 `../public/script_main/function_shortstonormal.js`로), `README.md`, `tests/README.md`

**인터페이스:**
- 이 작업이 만드는 것:
  - `package.json` scripts
    - `"typecheck": "tsc -p . && tsc -p scripts"`
    - `"build": "pnpm typecheck && node scripts/build.ts"`
    - `"test": "node --test \"tests/*.test.mjs\""`
    - `"e2e": "pnpm build && node tests/e2e/shorts.e2e.mjs"`
  - `scripts/build.ts`의 `const ENTRIES: Record<string, string>`: `dist` 파일명 → 진입점. 처음에는 `{ "background.js": "src/background.ts" }`만 있고, 이후 작업이 항목을 추가합니다.
  - 빌드 결과: `dist/`(= `public/` 복사본 + 번들), `release/youtube-helper-<public/manifest.json의 version>.zip`
  - E2E의 `EXTENSION_PATH` 기본값은 `<repo>/dist`입니다.

- [ ] **1단계: 쓰지 않는 파일 삭제 후 커밋**
  `html_main/`, `script_main/function_makeitless.js`와 manifest의 해당 줄을 지웁니다. `node --test "tests/*.test.mjs"`가 10개 통과하는지 확인하고 커밋합니다: `chore: 쓰지 않는 스크립트와 파일 삭제`.
  - 이 커밋에 설계 문서와 이 계획 문서도 함께 넣습니다.

- [ ] **2단계: 빌드 테스트 작성** `tests/build.test.mjs`
  `before`에서 `node scripts/build.ts`를 한 번 실행한 뒤 다음을 검사합니다.
  - `"dist에 manifest와 manifest가 참조하는 모든 파일이 있다"`
    - 대상: `content_scripts[].js/css`, `background.service_worker`, `web_accessible_resources[].resources`, `icons`, `action.default_icon`, `action.default_popup`, 그리고 `dist/popup.html`의 `<script src>`와 `<link href>`
    - 모두 `fs.existsSync(dist/...)`가 참이어야 합니다.
  - `"manifest 권한과 matches가 v2.0.3과 같다"`
    - `permissions`가 `["storage"]`와 deepEqual
    - 모든 `matches`가 `["https://www.youtube.com/*"]`와 deepEqual
    - `host_permissions`가 `undefined`
  - `"번들은 minify되고 source map이 없다"`
    - `dist/background.js`의 줄 수가 2줄 이하이고 `sourceMappingURL`이 없음
    - `dist` 안에 `*.map` 파일이 0개
  - `"스토어 zip 루트에 manifest.json이 있고 dist 파일만 담긴다"`
    - `release/youtube-helper-2.0.3.zip`을 `fflate.unzipSync`로 풉니다.
    - 키 목록이 `dist`의 파일 목록(`/` 구분자, 정렬)과 deepEqual이고 `manifest.json`을 포함해야 합니다.

- [ ] **3단계: 실패 확인**
  `node --test tests/build.test.mjs` → `scripts/build.ts`가 없어서 실패합니다.

- [ ] **4단계: 도구와 빌드 구현**
  - `package.json`: `private`, `"type": "module"`, `packageManager`, `engines`, 위 scripts, devDependencies `typescript`, `esbuild`, `@types/chrome`, `@types/node`, `fflate`, `puppeteer-core`
  - `pnpm-workspace.yaml`:
    ```yaml
    allowBuilds:
      esbuild: true
    ```
  - `tsconfig.json`: `strict`, `target`/`lib` `ES2022` + `DOM`, `DOM.Iterable`, `types: ["chrome"]`, `module: "ESNext"`, `moduleResolution: "bundler"`, `noEmit`, `include: ["src"]`
  - `scripts/tsconfig.json`: `types: ["node"]`, `module: "nodenext"`, `erasableSyntaxOnly`, `noEmit`, `include: ["build.ts"]`
  - `scripts/build.ts`
    - 경로 기준은 `import.meta.dirname`입니다.
    - 순서: `dist/` 삭제 → `public/`을 `dist/`로 복사 → `ENTRIES` 번들 → `release/`에 zip
    - zip은 `fflate.zipSync`를 쓰고, 경로는 `/` 구분자를 씁니다.
  - `src/background.ts`: `background.js`를 옮깁니다. 같은 동작입니다: `install`이나 `update` 때 언어가 `ko`면 `updatenote/update_ko.html`, 아니면 `update_en.html`을 엽니다.
  - `.gitignore`: `node_modules/`, `dist/`, `release/`, `tests/e2e/.profiles/`

- [ ] **5단계: 설치와 빌드 테스트**
  - `pnpm install` → 출력에 "Ignored build scripts"가 없어야 합니다.
  - `pnpm build` → 타입 에러 0개
  - `pnpm test` → 빌드 테스트 4개와 시뮬레이션 10개 PASS (시뮬레이션은 `public/`으로 옮긴 경로 기준)

- [ ] **6단계: E2E를 `dist/` 기준으로 바꾸고 업데이트 노트 검사 추가**
  - `EXTENSION_PATH` 기본값을 `path.join(here, "../../dist")`로 바꿉니다.
  - 정상 프로필 실행에 검사를 하나 추가합니다: `"install: 업데이트 노트 탭이 열린다"`. 브라우저 페이지 URL 중 하나가 `/\/updatenote\/update_(en|ko)\.html$/`와 맞아야 합니다.
  - `pnpm e2e` → `All passed`(검사 9개)

- [ ] **7단계: 문서**
  - `README.md` "Install from source": `pnpm install` → `pnpm build` → `dist/`를 "Load unpacked"로 올리기. 스토어에는 `release/`의 zip을 올린다고 적습니다.
  - `tests/README.md`: pnpm 명령(`pnpm test`, `pnpm e2e`)으로 바꾸고, `EXTENSION_PATH` 기본값이 `dist`임을 적습니다.

- [ ] **8단계: 커밋** `build: TypeScript 빌드 도구와 pnpm build 도입`

---

### Task 2: 설정 모듈과 팝업

**파일:**
- 생성: `src/shared/settings.ts`, `src/popup/popup.ts`, `tests/settings.test.mjs`
- 수정: `public/popup.html`(스크립트를 `<script src="popup.js" defer></script>` 하나만 남김), `scripts/build.ts`(`"popup.js": "src/popup/popup.ts"` 추가), `tests/build.test.mjs`, `tests/e2e/shorts.e2e.mjs`
- 삭제: `public/popup.js`
  - `public/settings.js`는 아직 남겨 둡니다. 4번 작업 전까지 콘텐츠 스크립트가 씁니다.

**인터페이스:**
- 이 작업이 만드는 것 (`src/shared/settings.ts`):
  ```ts
  export const defaults: { readonly hideRelated: 0; readonly wideLayout: 0; readonly pinPlayer: 0;
    readonly autoMiniPlayer: 1; readonly fabVisible: 1; readonly shortsAsVideos: 1; readonly captionScale: 100 };
  export type SettingKey = keyof typeof defaults;
  export interface Settings {
    readonly defaults: typeof defaults;
    readonly ready: Promise<void>;
    get(key: SettingKey): number;
    set(key: SettingKey, value: number | boolean): Promise<void>;
    readonly loaded: boolean;
    readonly available: boolean;
    subscribe(listener: (keys: SettingKey[]) => void): () => void;
  }
  export function createSettings(): Settings;
  ```
  - 동작은 `settings.js`와 같습니다.
    - `normalize`: `captionScale`은 50~200 범위로 자르고 10 단위로 반올림합니다.
    - 예전 값 이전은 `location.hostname === "www.youtube.com"`일 때만 합니다.
    - `received` 가드와 쓰기 직렬화도 그대로 둡니다.

- [ ] **1단계: 설정 테스트 작성** `tests/settings.test.mjs`
  - 테스트 준비
    - esbuild로 `src/shared/settings.ts`를 메모리에서 번들합니다(`format: "iife"`, `globalName: "__settings"`, `write: false`).
    - 가짜 `chrome`(`storage.local.get/set`, `storage.onChanged.addListener`), 가짜 `localStorage`, 가짜 `location`을 인자로 넘기는 `new Function`으로 실행합니다.
    - 가짜 `set`은 값을 저장하고 `onChanged` 리스너를 비동기로 호출합니다.
  - 검사 항목
    - `"기본값이 v2.0.3과 같다"`: `defaults`가 `{hideRelated:0, wideLayout:0, pinPlayer:0, autoMiniPlayer:1, fabVisible:1, shortsAsVideos:1, captionScale:100}`와 deepEqual
    - `"저장된 값이 기본값보다 우선한다"`: 저장값 `{captionScale:130, shortsAsVideos:0}` → `ready` 뒤 `get`이 `130`, `0`
    - `"예전 YouTube 설정을 한 번 옮긴다"`
      - 조건: hostname `www.youtube.com`, localStorage `{related_display:"display_none", caption_scale:"150"}`, 저장소 비어 있음
      - 결과: `get("hideRelated") === 1`, `get("captionScale") === 150`
      - `storage.local.set`이 `{hideRelated:1, captionScale:150}`으로 호출됨
    - `"captionScale은 범위 안으로 자르고 10 단위로 맞춘다"`: `set` 999 → 200, 44 → 50, 134 → 130
    - `"다른 곳의 변경을 구독자에게 알린다"`: `onChanged({shortsAsVideos:{newValue:0}}, "local")` → 리스너가 `["shortsAsVideos"]`를 받고 `get`이 `0`

- [ ] **2단계: 실패 확인** `node --test tests/settings.test.mjs` → 파일이 없어서 실패합니다.

- [ ] **3단계: 빌드 테스트와 E2E 팝업 검사 추가**
  - `tests/build.test.mjs`: `"popup.html은 팝업 번들 하나만 불러온다"`. `dist/popup.html`의 `<script src>` 목록이 `["popup.js"]`와 deepEqual이어야 합니다. 실행 → 실패 확인
  - E2E: 정상 프로필에 `"popup: 설정 스위치가 켜지고, Shorts 변환을 끄면 Shorts가 남는다"` 검사를 추가합니다. 설정을 바꾸는 검사이므로 다른 검사와 섞이지 않게 별도 `withCopy` 브라우저에서 실행합니다.
    - 서비스 워커 타깃 URL에서 확장 id를 얻어 `chrome-extension://<id>/popup.html`을 엽니다.
    - `#shorts-as-videos`가 `disabled`에서 풀리고 `#shorts-label` 텍스트가 비어 있지 않은지 봅니다.
    - 스위치를 클릭해 끈 뒤, 새 탭에서 `/shorts/A`를 열면 6초 동안 `/shorts/A`에 머물러야 합니다.
  - 이 E2E 검사는 기존 코드에서도 통과합니다. 동작이 같은지 보는 기준 테스트입니다.

- [ ] **4단계: `src/shared/settings.ts`와 `src/popup/popup.ts` 구현**
  - `popup.ts`는 `popup.js`를 옮기되, 전역 대신 `createSettings()`를 씁니다.
  - DOM 조회 결과는 실제 요소 타입(`HTMLInputElement` 등)으로 좁히고, 없으면 바로 종료합니다.

- [ ] **5단계: 테스트 통과 확인**
  - `pnpm build` → 타입 에러 0개
  - `pnpm test` → 모두 PASS
  - `pnpm e2e` → `All passed`

- [ ] **6단계: 커밋** `refactor: 설정 모듈과 팝업을 TypeScript로 전환`

---

### Task 3: Shorts 전환 (`content-start` 번들)

**파일:**
- 생성: `src/content/shorts.ts`, `src/content/start.ts`, `src/content/events.ts`
- 수정:
  - `public/manifest.json`
    - `document_start` 항목의 `js`를 `["content-start.js"]`로 바꿉니다.
    - `document_idle` 항목의 `js` 맨 앞에 `"settings.js"`를 다시 넣습니다. 4번 작업 전까지 기존 스크립트가 전역 설정을 씁니다.
  - `scripts/build.ts`: `"content-start.js": "src/content/start.ts"` 추가
  - `tests/shorts.test.mjs`, `tests/build.test.mjs`
- 삭제: `public/script_main/function_shortstonormal.js`

**인터페이스:**
- 이 작업이 쓰는 것: 2번 작업의 `Settings`, `createSettings`
- 이 작업이 만드는 것:
  ```ts
  // src/content/shorts.ts
  export type ShortsSettings = Pick<Settings, "ready" | "get" | "subscribe">;
  export function startShorts(settings: ShortsSettings): void;
  // src/content/start.ts — 진입점: startShorts(createSettings())
  // src/content/events.ts — DocumentEventMap 확장:
  //   "yt-navigate-start" | "yt-navigate-finish" | "yt-page-data-updated": Event
  ```
  - 상수와 키는 그대로입니다: `BOUNCE_WINDOW_MS = 15000`, `BOUNCED_MEMORY_MS = 24h`, `WATCH_ROOT_VE = 3832`, 저장 키 3개
  - `shorts.ts`는 `Settings`를 `import type`으로만 가져옵니다. 그래야 테스트 번들에 설정 코드가 섞이지 않습니다.

- [ ] **1단계: 시뮬레이션 테스트를 번들 방식으로 바꾸기**
  - `SCRIPT` 기본값을 `src/content/shorts.ts`로 바꿉니다.
  - esbuild로 메모리 번들(`format: "iife"`, `globalName: "__shorts"`, `write: false`)을 만듭니다.
  - 하네스의 `new Function` 본문을 `번들 코드 + "\n__shorts.startShorts(globalThis.youtubeHelperSettings);"`로 바꿉니다.
  - 시나리오 10개는 그대로 둡니다.
- [ ] **2단계: 실패 확인** `node --test tests/shorts.test.mjs` → 파일이 없어서 실패합니다.
- [ ] **3단계: 빌드 테스트 추가**
  - `"Shorts 번들이 document_start에서 실행된다"`: manifest의 `content_scripts[0]`이 `{js:["content-start.js"], run_at:"document_start"}`를 포함해야 합니다.
  - 실행 → 실패 확인
- [ ] **4단계: `shorts.ts`, `start.ts`, `events.ts` 구현**
  `function_shortstonormal.js`의 IIFE 본문을 `startShorts` 안으로 옮기고, 전역 `settings` 대신 인자를 씁니다.
- [ ] **5단계: 테스트 통과 확인**
  - `pnpm test` → 시뮬레이션 10개와 빌드 테스트 PASS
  - 확인용 변형: `!appReady ||` 조건을 뺀 사본을 `SCRIPT=`로 돌리면 1개 이상 FAIL이어야 합니다. 번들 방식으로 바꾼 뒤에도 하네스가 제대로 검사하는지 보는 것입니다.
  - `pnpm e2e` → `All passed`
- [ ] **6단계: 커밋** `refactor: Shorts 전환을 TypeScript 모듈로 전환`

---

### Task 4: 툴바와 기능 모듈 (`content-main` 번들)

**파일:**
- 생성: `src/content/ui.ts`, `src/content/main.ts`, `src/content/related-wide.ts`, `src/content/hover.ts`, `src/content/captions.ts`, `src/content/pip.ts`, `src/content/top.ts`
- 수정:
  - `src/content/events.ts`
  - `public/manifest.json`: `document_idle` 항목의 `js`를 `["content-main.js"]`로, CSS는 그대로
  - `scripts/build.ts`: `"content-main.js": "src/content/main.ts"` 추가
  - `tests/build.test.mjs`, `tests/e2e/shorts.e2e.mjs`
- 삭제: `public/settings.js`, `public/script_main/`

**인터페이스:**
- 이 작업이 쓰는 것: `Settings`, `SettingKey`, `createSettings` (2번 작업), `events.ts` (3번 작업)
- 이 작업이 만드는 것:
  ```ts
  // src/content/ui.ts — 전역 youtubeHelper와 content-script.js를 대체
  export const settings: Settings;               // 이 번들에서 createSettings()를 한 번 호출
  export type IconName = "related" | "wide" | "pin" | "pip" | "top" | "close" | "add";
  export function message(key: string, fallback?: string): string;
  export function saveSetting(key: SettingKey, value: number, toolbar?: HTMLElement): Promise<boolean>;
  export function icon(name: IconName): SVGSVGElement;
  export function button(className: string, iconName: IconName, label: string, toggle?: boolean): HTMLButtonElement;
  export function setButton(button: HTMLButtonElement, label: string, pressed?: boolean): void;
  export function announce(toolbar: HTMLElement, text: string): void;
  export function updateTheater(watch: HTMLElement): void;
  export function getPlayer(watch: HTMLElement): HTMLElement | null;
  export function setFloatingPlayer(watch: HTMLElement, player: HTMLElement | null): void;
  export function startToolbar(): void; // content-script.js 끝부분: 구독, yt-navigate 리스너, MutationObserver, 첫 schedule

  // src/content/events.ts 추가
  export interface ReadyDetail { watch: HTMLElement; toolbar: HTMLElement; mount: HTMLElement; signal: AbortSignal }
  // DocumentEventMap: "youtube-helper-ready": CustomEvent<ReadyDetail>;
  //                   "youtube-helper-update": Event;
  //                   "youtube-helper-settings-change": CustomEvent<{ keys: SettingKey[] }>

  // 기능 모듈은 각각 자신의 "youtube-helper-ready" 리스너를 등록
  export function setupRelatedWide(): void;  // related-wide.ts
  export function setupHover(): void;        // hover.ts
  export function setupCaptions(): void;     // captions.ts
  export function setupPip(): void;          // pip.ts
  export function setupTop(): void;          // top.ts
  ```
  - `main.ts`는 `startToolbar(); setupRelatedWide(); setupHover(); setupCaptions(); setupPip(); setupTop();` 순서로 호출합니다. v2.0.3 manifest 순서와 같아서, `hover`가 툴바 버튼을 복제하는 시점이 그대로 지켜집니다.
  - `message()`의 `try/catch`와 `i18nAvailable` 처리는 그대로 둡니다. 확장을 다시 불러온 뒤 남은 탭을 보호하는 코드입니다.

- [ ] **1단계: 빌드 테스트 추가**
  - `"dist에는 번들 4개만 스크립트로 들어간다"`
    - `dist` 안의 `*.js` 목록(정렬)이 `["background.js","content-main.js","content-start.js","popup.js"]`와 deepEqual
    - manifest `content_scripts`의 `js`가 `[["content-start.js"],["content-main.js"]]`와 deepEqual
  - 실행 → 실패 확인
- [ ] **2단계: E2E 툴바 검사 추가**
  - 정상 프로필에 `"toolbar: 관련 영상 버튼이 설정을 저장하고 화면에 반영한다"` 검사를 추가합니다.
    - 시청 페이지에서 `.related_collapse_button`을 클릭 → `#related`에 `yh-related-hidden` 클래스가 생기고, 버튼의 `aria-pressed`가 `"true"`
    - 다시 클릭 → 원래대로
  - `pnpm e2e`로 기존 코드에서 통과하는지 먼저 확인합니다(기준 테스트).
- [ ] **3단계: 모듈 구현**
  - `content-script.js` → `ui.ts`
  - 각 기능 파일 → `setupX()` 함수 하나로 감쌉니다(본문은 그대로).
  - 전역 `globalThis.youtubeHelper` 참조는 `import`로 바꿉니다.
  - `strict` 때문에 드러난 실제 버그는 고치지 않고 목록에 적습니다.
- [ ] **4단계: 전체 확인**
  - `pnpm build` → 타입 에러 0개, `release/youtube-helper-2.0.3.zip` 생성
  - `pnpm test` → 모두 PASS
  - `pnpm e2e` → `All passed`
  - `git status`에 `dist/`, `release/`, `node_modules/`가 나오지 않아야 합니다.
- [ ] **5단계: 커밋** `refactor: 툴바와 기능 스크립트를 TypeScript 모듈로 전환`
- [ ] **6단계: 보고**
  - 바뀐 구조를 요약합니다.
  - 테스트 결과를 보고합니다.
  - `strict`가 드러낸 버그 목록을 보고합니다. 없으면 "없음"이라고 적습니다.
