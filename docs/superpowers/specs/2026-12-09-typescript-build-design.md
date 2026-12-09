# TypeScript 전환과 빌드 파이프라인 설계

작성일: 2026-12-09 · 브랜치: `refactor` · 기준: v2.0.3 (`63924ee`)

## 1. 목적

- **왜 바꾸나:** 지금 JavaScript는 관리하기 번거롭습니다. 스크립트 9개가 전역 변수와 manifest의 로드 순서로 이어져 있고, 설정 키나 DOM을 잘못 써도 실행해 보기 전에는 알 수 없습니다.
- **무엇을 하나:** TypeScript로 옮겨 이 연결을 `import`로 바꾸고, 실수를 타입 검사로 잡습니다.
- **배포:** `pnpm build` 한 번으로 minify된 확장과 Chrome 웹 스토어에 올릴 zip이 나오게 합니다.
- **나중을 위해:** 팝업을 React/Tailwind/shadcn으로 바꿀 가능성이 있습니다. 이번에는 하지 않지만, 그 길을 막지 않는 구조로 만듭니다.

## 2. 목표 / 비목표 / 안티 목표

**목표**
- 확장 코드 전체(콘텐츠 스크립트, 팝업, 백그라운드, 설정)를 TypeScript `strict`로 옮깁니다.
- 전역 연결(`youtubeHelperSettings`, `youtubeHelper`, manifest 로드 순서)을 모듈 `import`로 바꿉니다.
- `pnpm build`로 타입 검사, 번들과 minify, 정적 파일 복사, zip 생성을 한 번에 합니다.
- 사용자가 보는 동작은 v2.0.3과 같게 유지하고, 기존 시뮬레이션 테스트와 E2E로 확인합니다.
- 실제 빌드를 돌려 결과물을 확인합니다.

**비목표**
- 팝업 UI를 React, Tailwind, shadcn으로 다시 만드는 일
- 기능 추가나 변경, UI 변경, 버전 올리기
- 개발용 watch 모드나 자동 새로고침, lint/format 도구 도입, source map 배포
- YouTube에 주입하는 CSS를 Tailwind로 바꾸는 일

**안티 목표 (기술적으로 돌아가도 실패로 보는 것)**
- 사용자가 보는 동작이 바뀌는 것. 예: Shorts 전환 시점, 툴바와 플로팅 플레이어, 설정 동기화, 업데이트 노트 탭
- 과한 구조. 예: 프레임워크 도입, 쓰이지 않는 추상화 계층, 필요 이상의 파일 쪼개기
- 난독화. 웹 스토어 정책 위반입니다. minify는 허용됩니다.
- 새 권한이나 새 호스트 권한 추가
- 기존 사용자의 저장된 설정을 잃는 것

## 3. 제약

- **Manifest V3:** 콘텐츠 스크립트는 ES 모듈로 로드할 수 없으므로 진입점마다 IIFE 번들을 만듭니다.
- **실행 시점:** Shorts 스크립트는 `document_start`에서 실행해야 합니다. YouTube 앱의 첫 `yt-navigate-finish`를 놓치면 페이지 안 이동이 덮어써집니다(v2.0.3 수정 내용). 나머지 콘텐츠 스크립트는 지금처럼 `document_idle`에서 실행합니다.
- **그대로 유지할 이름:** 사용자 상태가 걸려 있어 바꾸면 안 됩니다.
  - `chrome.storage.local` 키: `hideRelated`, `wideLayout`, `pinPlayer`, `autoMiniPlayer`, `fabVisible`, `shortsAsVideos`, `captionScale`
  - 예전 `localStorage` 키: `related_display`, `right_blank_display`, `Hovering_status`, `caption_scale`
  - Shorts 상태 키: `youtubeHelper:shorts*`
- **그대로 유지할 경로 (빌드 결과 기준):** 코드나 manifest가 직접 참조합니다.
  - `sfx/popcat.mp3` (`web_accessible_resources`)
  - `updatenote/update_ko.html`, `updatenote/update_en.html` (백그라운드가 엽니다)
  - `_locales/`, `images/`
- **도구:** pnpm 11.x, Node 24. 빌드 스크립트는 Node의 TypeScript 타입 제거 기능으로 `.ts`를 바로 실행하므로 Node 22.18 이상이 필요합니다. `package.json`의 `engines`에 적습니다.

## 4. 접근 방식

| | esbuild + 빌드 스크립트 **(선택)** | Vite | WXT |
|---|---|---|---|
| 방식 | `tsc`로 타입 검사, esbuild로 번들과 minify, 짧은 스크립트로 복사와 zip | 웹앱 빌드 도구에 확장용 설정 | 확장 전용 프레임워크(폴더 규칙, manifest 생성, zip 내장) |
| 장점 | 가장 단순하고 과정이 다 보입니다. manifest를 직접 통제합니다. | 나중에 React를 얹기 쉽습니다. | 직접 관리할 코드가 가장 적습니다. |
| 단점 | 빌드 스크립트를 직접 유지해야 합니다. | IIFE 콘텐츠 스크립트를 여러 개 만들려면 설정이 늘어납니다. | 구조를 프레임워크 방식으로 바꿔야 하고, 지금 규모에는 과합니다. |

**esbuild를 고른 이유:** 사용자가 직접 골랐습니다. "과하지 않게"라는 방향에 가장 맞고, 1,500줄 규모에 적당하며, 지금처럼 manifest를 직접 관리할 수 있습니다. 나중에 React 팝업이 필요해져도 esbuild가 JSX를 처리하므로 막히지 않습니다.

## 5. 결정된 설계

### 5.1 폴더 구조

```
src/
  shared/settings.ts       ← settings.js (팝업과 콘텐츠 스크립트가 함께 씀)
  content/
    start.ts               ← document_start 진입점: startShorts(settings) 호출
    shorts.ts              ← function_shortstonormal.js
    main.ts                ← document_idle 진입점: 아래 모듈을 기존 manifest 순서대로 import
    ui.ts                  ← content-script.js (툴바와 공용 함수, 전역 youtubeHelper를 대체)
    related-wide.ts        ← button_removerightblank.js
    hover.ts               ← button_hover.js
    captions.ts            ← function_captions.js
    pip.ts                 ← button_pip.js
    top.ts                 ← button_top.js
    events.ts              ← 커스텀 DOM 이벤트 타입 선언
  popup/popup.ts           ← popup.js
  background.ts            ← background.js
public/                    ← 그대로 dist/로 복사
  manifest.json  popup.html  popup.css
  _locales/  images/  sfx/  updatenote/  css_main/style-injector.css
scripts/build.ts
tests/
```

파일 이름은 기능을 드러내도록 바꿉니다. 기존 파일과의 대응은 위 화살표와 같습니다.

### 5.2 빌드 결과 (`dist/`)

| 파일 | 진입점 | 형식 | 로드 위치 |
|---|---|---|---|
| `content-start.js` | `src/content/start.ts` | IIFE | manifest `content_scripts`, `document_start` |
| `content-main.js` | `src/content/main.ts` | IIFE | manifest `content_scripts`, `document_idle`, `css_main/style-injector.css`와 함께 |
| `background.js` | `src/background.ts` | IIFE | manifest `background.service_worker` (`"type": "module"` 없이) |
| `popup.js` | `src/popup/popup.ts` | IIFE | `popup.html`의 `<script>` 하나 (`settings.js` 태그는 제거) |

- esbuild 옵션은 `bundle`, `minify`, `format: "iife"`, source map 없음입니다. `target`은 Chrome 최신 안정판 기준으로 맞추고, 정확한 값은 빌더가 정합니다.
- manifest의 `content_scripts`와 `background`는 위 파일명으로 바꿉니다. `permissions`, `matches`, `web_accessible_resources`는 그대로 둡니다.

### 5.3 모듈 사이 연결

- **설정:** `src/shared/settings.ts`가 지금 `settings.js`와 같은 API(`defaults`, `ready`, `get`, `set`, `loaded`, `available`, `subscribe`)를 가진 객체를 export합니다.
  - 콘텐츠 번들이 둘이라 콘텐츠 쪽 인스턴스도 둘(start, main)이 됩니다. 둘 다 `chrome.storage.onChanged`로 동기화되므로 사용자가 보는 동작은 같습니다. 팝업은 지금도 따로 인스턴스를 씁니다.
  - 예전 `localStorage` 값을 옮기는 처리가 두 번 실행될 수 있지만, 저장된 값이 있으면 건너뛰므로 결과는 같습니다. **(내 판단)**
- **툴바와 공용 함수:** 전역 `youtubeHelper`는 `ui.ts`의 export로 바꾸고, 각 기능 모듈이 import합니다.
- **커스텀 DOM 이벤트:** `youtube-helper-ready`, `youtube-helper-update`, `youtube-helper-settings-change` 세 개를 **그대로 둡니다.** (`youtube-helper-actions`, `youtube-helper-caption-scale`은 이벤트가 아니라 요소 id입니다.)
  - `main.ts`는 기능 모듈을 기존 manifest 순서대로 import합니다. `hover.ts`는 다른 모듈이 `youtube-helper-ready`를 먼저 처리한 뒤 툴바 버튼을 복제하므로, 이 순서가 리스너 순서를 그대로 지켜 줍니다. 대신 `events.ts`에서 `DocumentEventMap`을 확장해 `detail`에 타입을 붙입니다. 이벤트를 함수 호출로 바꾸는 재설계는 하지 않습니다(과한 구조 방지). **(내 판단)**
- **설정 키 타입:** 설정 키는 `defaults`에서 도출한 `SettingKey` 타입을 씁니다. 잘못된 키는 컴파일 에러가 납니다.

### 5.4 타입 수준

- `tsconfig`: `strict: true`, `lib: ["ES2022", "DOM", "DOM.Iterable"]`, `noEmit`(번들은 esbuild가 만듭니다). 타입 정의는 `@types/chrome`을 씁니다.
- `any`는 쓰지 않는 것을 원칙으로 합니다. YouTube 플레이어 메서드처럼 공개 타입이 없는 것은 실제로 쓰는 메서드만 좁게 선언합니다(예: `getVideoData`, `.ytp-size-button` 클릭).
- `strict` 전환 중 실제 버그가 드러나면 **동작은 바꾸지 않고** 목록으로 기록해 보고합니다. 고칠지는 따로 정합니다.

### 5.5 `pnpm build`

```
"build": "tsc --noEmit && node scripts/build.ts"
```

`scripts/build.ts`가 하는 일:
1. `dist/`를 비웁니다.
2. esbuild로 진입점 4개를 번들하고 minify합니다.
3. `public/`을 `dist/`로 복사합니다.
4. zip을 만듭니다: `release/youtube-helper-<manifest 버전>.zip`. zip 루트에 `manifest.json`이 오게 합니다(웹 스토어 요구 사항). 라이브러리는 의존성이 없는 `fflate`를 씁니다. **(내 판단)**

### 5.6 패키지와 스크립트 (루트 `package.json`, pnpm)

- `scripts`:
  - `build`: 위와 같습니다.
  - `typecheck`: `tsc --noEmit`
  - `test`: 시뮬레이션 테스트
  - `e2e`: 빌드한 다음 `dist/`를 대상으로 E2E
- `devDependencies`: `typescript`, `esbuild`, `@types/chrome`, `@types/node`(빌드 스크립트 타입 검사용), `fflate`, `puppeteer-core`
  - 확장 코드에 Node 타입이 섞이지 않도록, 빌드 스크립트는 별도 `tsconfig`로 검사합니다. **(내 판단)**
- pnpm 10 이상은 의존성의 설치 스크립트를 기본으로 막습니다. esbuild의 설치 스크립트만 pnpm 설정에서 허용합니다.
- 패키지 매니저를 pnpm 하나로 통일하므로 `tests/package.json`과 `tests/package-lock.json`은 지웁니다.
- `.gitignore`에 `node_modules/`, `dist/`, `release/`, `tests/e2e/.profiles/`를 넣습니다.

### 5.7 테스트

- **시뮬레이션 (`tests/shorts.test.mjs`):** `shorts.ts`가 `startShorts(settings)`를 export하게 합니다.
  - 테스트는 esbuild로 `shorts.ts`를 메모리에서 번들한 뒤 기존 하네스(가짜 탭과 전역)에서 실행하고, `startShorts(가짜 설정)`을 호출합니다.
  - 다른 사본을 테스트하는 `SCRIPT=` 지정은 번들할 경로로 계속 지원합니다.
  - 기존 10개 시나리오가 수정 없이 모두 통과해야 합니다.
- **E2E (`tests/e2e/shorts.e2e.mjs`):** 기본으로 `dist/`를 로드합니다.
  - 기존 8개 검사를 유지합니다.
  - 팝업 확인을 하나 추가합니다. 팝업 페이지를 열어 설정 스위치가 활성화되고, 저장된 값이 반영되는지 봅니다.
- 테스트 파일은 `.mjs`로 둡니다(배포되는 코드가 아니므로). **(내 판단)**

### 5.8 정리

- `html_main/html-injector.html`은 어디서도 참조하지 않으므로 삭제합니다.
- `script_main/function_makeitless.js`는 2022년 YouTube 개편 이전 선택자(`ytd-video-secondary-info-renderer`)를 찾습니다.
  - 2026-12-09에 실제 시청 페이지 두 곳에서 확인했더니 이 선택자와 상위 요소가 모두 0개였습니다. 지금 설명란은 `ytd-text-inline-expander`를 씁니다.
  - 그래서 이 파일은 아무 동작도 하지 않고 영상을 열 때마다 콘솔에 `"this can't be happen!"`만 남깁니다. **TS로 옮기지 않고 삭제합니다. (내 판단)**
- README의 "Install from source"를 `pnpm install` → `pnpm build` → `dist/` 로드 순서로 바꿉니다. 스토어에는 `release/`의 zip을 올린다고 적습니다. `tests/README.md`도 pnpm 기준으로 바꿉니다.

## 6. 완료 조건

- `pnpm build`가 성공합니다. 타입 에러 0개, `dist/`와 zip 생성, zip 루트에 `manifest.json`이 있어야 합니다.
- `pnpm test`: 시뮬레이션 10개가 모두 통과합니다.
- `pnpm e2e`: 기존 8개와 팝업 확인이 모두 통과합니다. 대상은 `dist/`입니다.
- manifest의 `permissions`와 `matches`가 v2.0.3과 같습니다.
- 빌드 결과에 source map이 없고, minify만 했을 뿐 난독화는 하지 않았습니다.
- 커밋은 의미 단위로 나눕니다. 예: 빌드 도구 도입, 모듈 전환, 테스트 연결, 정리.
  - 이 설계 문서는 첫 커밋에 함께 넣습니다. **(내 판단)**
  - `REPORT.md`는 커밋하지 않습니다.
- `strict` 전환 중 발견한 실제 버그 목록은 작업을 마칠 때 보고합니다.

## 7. 빌더에게 맡기는 것

- 각 모듈 안의 함수 나누기, 타입과 변수 이름
- esbuild `target` 값, `fflate` 사용 방식, 빌드 스크립트의 세부 구조
- `tsconfig`의 세부 옵션 (`strict` 이외)
