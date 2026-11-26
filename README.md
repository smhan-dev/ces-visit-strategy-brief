# BLT & Partners · CES 2027 방문 전략 (가칭)

한국 기업이 CES 2027 출장을 팀 회의에서 결정할 수 있도록, 방문 목적·예산을 받아 부스·세션·동선·패스 비용을 비교하는 웹 앱입니다.
범위는 담당자 1명의 CES 하루입니다. 투자 검토·투자 제안 도구가 아닙니다.
흐름: 방문 조건(`/brief`: ① 방문 목적 → ② 일정·예산 → ③ 꼭 들을 발표·미팅, 선택 사항) → 부스 선택(`/booths`, 부스 선택·제외) → 일정 비교(`/routes`: 선택을 가르는 사실 한 문장 → 안을 열로 나란히 둔 비교표 → 비용·입장 조건 → 보고 있는 안의 비용·시간표·동선) → 메모 복사·인쇄(보고 있는 안만).
랜딩 예시, 부스 선택, 일정 비교, 메모, 인쇄는 모두 `planFromBrief`(src/engine/plan.ts) 한 경로로 계산합니다.

## 실행

Node.js 20 이상만 있으면 됩니다. 런타임 의존성은 없습니다.

```bash
npm install          # TypeScript(개발 의존성)만 설치. 전역 tsc가 있으면 생략 가능
npm test             # 추천·가격 엔진 합격 기준 테스트(node:test)
npm run build        # dist/ 생성
npm start            # 빌드 후 http://127.0.0.1:5173/ 에서 실행 (PORT=8080 npm start 로 포트 변경)
npm run preview      # 이미 빌드한 dist/ 만 서빙
```

`dist/`는 정적 파일입니다. `/brief`, `/booths`, `/routes`에도 같은 화면 셸을 두었으므로 아무 정적 서버에서나 새로고침·직접 접근이 됩니다.

### 화면 구성 원칙

보고서를 읽는 화면이 아니라 결정을 내리는 화면으로 편집합니다. 기본 화면에는 선택지와 선택의 결과를 두고, 서비스가 자기 기능을 설명하는 문장은 넣지 않습니다. 추가금이 미확인이면 추천을 단정하지 않고, 어떤 금액에서 예산 안에 드는지를 보입니다. 판단을 뒤집는 사실(필수 포기·미확인 추가금·좌석·초청 제한)과 출처·확인일은 짧게 남기고 접지 않습니다. 강조색(오렌지)은 주 버튼과 동선 번호에만 씁니다. 화면 밀도는 `node scripts/ui-audit.mjs`(Playwright 필요)로 다시 잴 수 있습니다.

- **헤더**: 발행 주체(BLT & Partners 글자 워드마크, 홈 링크) / 도구명(CES 2027 방문 전략. 넓은 화면은 워드마크 아래, 좁은 화면은 같은 줄) / 탐색(방문 조건·부스 선택·일정 비교)을 나눕니다. 공식 로고 파일이 없어 글자 워드마크를 쓰고, 인쇄물에도 한 번만 나옵니다. ‘가칭’ 표기는 바닥글과 홈 링크의 접근 가능한 이름에 둡니다.
- **선택 컨트롤**: 단일 선택·복수 선택·발표 우선순위(안 함·선택·필수)는 모두 네이티브 라디오·체크박스입니다. 선택은 브랜드 주황(선택 표시용 #d9480f, 바탕 대비 3:1 이상) 테두리와 옅은 바탕으로, 키보드 초점은 바깥쪽 잉크 외곽선으로 따로 보입니다. 기본값 ‘안 함’은 강조하지 않습니다. 선택해도 라벨의 글꼴·굵기·폭이 바뀌지 않고 이웃이 밀리지 않습니다. 부스 선택·제외와 비교안 보기는 문구가 고정된 버튼 + 고정 폭 마커(✓ × ●) + `aria-pressed`입니다. 취소는 현재 상태에 따라 선택 취소·제외 취소로 표시합니다. 상태별 모양은 `src/styles/app.css` 머리말의 상태 표에 있습니다(기본·hover·pressed·selected·focus-visible·disabled·invalid, 고대비 모드 포함).
- **비교안 이름**: 최적화 관점(목적 우선·이동 최소)이 아니라 안끼리 실제로 다른 점으로 부릅니다. 예: 발표 유지 / 비용 절감. 이동 횟수가 같으면 ‘이동 최소’라고 부르지 않습니다(`optionTitles`, src/engine/verdict.ts).
- **용어**: 우선순위 필수·선택·안 함, 미정(정하지 않은 예산), 부스 상태 선택 전·담음·제외, 미산정(입력 안 한 교통·식비, $0 아님), 미확인(공식 단가 없음), 조건부(대표단 경로 가정), 공개 정가·추가 비용 없음(금액의 성격). 부스 동사는 선택·제외·취소. 정의는 `src/ui/shared.ts`의 `TERMS`. ‘관심’은 관심 기술·관심 기업(입력 주제)에만 씁니다.
- **오류**: ‘다음 단계’를 누를 때만 검사합니다. 하나를 고치면 요약 개수·인라인 문구·`aria-invalid`가 함께 줄고, 입력하는 동안 새 오류를 만들지 않습니다.

### 정적 호스팅·경로

- 올릴 폴더는 빌드된 **`dist/`** 입니다. 프로젝트 루트의 `index.html`은 빌드 전 원본이라 그대로 서빙하면 앱이 뜨지 않고 안내 문구만 보입니다.
- 자산 경로는 상대 경로이고 앱이 기준 경로를 스스로 계산하므로, 도메인 루트(`/`)와 하위 경로(예: GitHub Pages 프로젝트 사이트 `/ces-visit-strategy-brief/`) 모두 같은 빌드로 동작합니다.
- 하위 경로에 올릴 때는 없는 주소용 `404.html`이 자산을 찾도록 `BASE_PATH`를 지정해 빌드합니다: `BASE_PATH=/ces-visit-strategy-brief/ npm run build` (Windows PowerShell: `$env:BASE_PATH='/ces-visit-strategy-brief/'; npm run build`). 지정하지 않으면 `/` 기준입니다.
- `dist/index.html`을 파일로 직접 여는 방식(`file://`)은 브라우저가 ES 모듈 로딩을 막아 지원하지 않습니다. 이때는 빈 화면 대신 접속 오류 안내가 나옵니다. `npm start` 또는 정적 서버로 여세요.

화면 흐름 점검(선택): Chromium과 `playwright-core`가 있으면 390px·1280px에서 예시 → 항목별 수정 → 부스 선택·제외 → 다른 안 보기 → 핀 선택 → 메모 복사 → 인쇄를, 320·768px과 200% 확대(640px)에서 가로 넘침을 자동 확인합니다.

```bash
PLAYWRIGHT_CORE=/path/to/playwright-core CHROME_PATH=/path/to/chrome npm run e2e   # 결과·스크린샷·PDF: artifacts/e2e/
E2E_ONLY=mainFlow,layoutWidths npm run e2e                                          # 일부만
```

- 테스트는 가상 기업·가상 제품명만 쓰고, 실제 클립보드를 읽거나 쓰지 않습니다(`navigator.clipboard.writeText`를 테스트 함수로 바꿔 넘겨받은 글을 확인하고, 권한 거부도 흉내 냅니다).
- 한글 글꼴이 없는 CI·샌드박스에서도 줄바꿈·넘침을 실제에 가깝게 재도록 테스트 전용 한글 폭 대용 글꼴(`scripts/hangul-proxy-font.mjs`, 모든 한글을 0.92em 네모로 그림)을 겁니다. 배치 측정용이며 글자 모양·타이포그래피는 판단할 수 없습니다. `E2E_NO_PROXY_FONT=1`로 끕니다.

## 스택을 이렇게 정한 이유

지시서는 빈 폴더일 때 React + Vite + TypeScript를 권했지만, 구현 환경에서 npm 레지스트리 접근이 막혀 패키지를 설치할 수 없었습니다.
빌드와 테스트를 실제로 돌려 확인하기 위해 **의존성 없는 TypeScript + CSS**로 만들었습니다(`tsc`로 ES 모듈 출력, `node:test`로 테스트).
추천·가격 엔진(`src/engine`)과 데이터(`src/data`)는 DOM을 쓰지 않는 순수 모듈이라 React로 옮길 때 그대로 재사용할 수 있습니다.

## 구조

```
src/config.ts          운영사·상품명, 데이터 확인일, 계획용 여유(같은 홀 10분/다른 장소 30분), 부스 제안 범위
src/data/sample.ts     검증 표본: 기업·트랙·세션(facts = 공개 사실, planner = 기획자 제안 분류·질문)
src/data/exhibitors.ts 전시사(부스) 표본: facts = 공식 사실·출처, operator = 운영자 해석
src/data/pricing.ts    패스 정가 구간, 대표단 조건부 혜택
src/data/sources.ts    공통 출처 URL
src/data/map.ts        비축척 개략도 좌표(도식용)
src/data/examples.ts   예시용 가상 프로필(한빛모빌리티)
src/engine/            순수함수: 전시사 검사(exhibitors) → 부스 발견(discover) → 담은 부스 정리(plan)
                       → 자격 필터 → 일정 배치 → 관점별 비교 → 패스·비용 → 메모·지도 모델
src/engine/verdict.ts  결과 한 문장 판단·짧은 활동 이름·비교 축(얻는 것·포기하는 것)
src/engine/sessionPicker.ts 3단계 발표 분류(방문일·다른 날·가용 시간 밖·필수와 충돌)
src/ui/, src/main.ts   화면(랜딩·브리프·부스·결과), 라우터, sessionStorage 저장. 공통 용어·답 요약·입력 지우기는 src/ui/shared.ts
src/styles/app.css     디자인 토큰, 반응형, A4 인쇄
tests/engine.test.ts   가격·동선 합격 기준 사례 테스트
tests/discovery.test.ts 부스 발견·선택·전시사 데이터 검사·입력 안전성 테스트
tests/ux.test.ts       질문 순서·오류 다시 맞추기·한 문장 판단·비교 축·발표 분류 테스트
scripts/               빌드·정적 서버·화면 점검
```

## 문구 변경 검수

고객용 문체와 표시 조건은 AGENTS.md를 따릅니다. 비용 행은 CostRow.kind로 구분합니다. 보유 패스의 추가 입장비, 일반 정가, 대표단 조건부 금액을 각각 표시하며, 인쇄 제목은 선택한 일정안에 맞춥니다. 메모는 실제 미팅 희망 입력으로 후속 문의를 구성합니다. 화면 점검에는 비용 상태 6종과 선택안 인쇄 제목, 고객용 문체 검사가 포함됩니다.

## 운영자가 한 줄만 바꾸는 법

**패스 가격** — `src/data/pricing.ts`의 `tiers` 숫자를 고칩니다.

```ts
{ from: '2026-12-01', until: '2027-01-09', standard: 349, premium: 1750 },
```

개별 트랙 단가는 공개 가격을 확인하지 못해 넣지 않았습니다. 0이나 추정값을 넣지 마세요. 화면은 ‘추가금 미확인’으로 표시하고 총액·예산 내 여부를 단정하지 않습니다.

**세션 시각·장소** — `src/data/sample.ts`에서 해당 활동의 `facts`만 고칩니다. 예: W218 세션 시각 변경

```ts
timing: { kind: 'fixed', date: '2027-01-06', start: '11:00', end: '11:40' },
venue: { zone: 'lvcc-west', building: 'LVCC West Hall', floor: '2층', room: 'W218', disclosed: true },
```

새 장소에 핀을 두려면 `src/data/map.ts`의 `PIN_POSITIONS`에 같은 ID로 좌표를 추가합니다(없으면 구역 중앙에 표시). 데이터를 고친 뒤 `DATA_VERIFIED_AT`(`src/config.ts`)을 새 확인일로 바꾸고 `npm test && npm run build`를 실행합니다.

**운영사·상품명** — `src/config.ts`의 `BRAND`.

## 전시사 추가 (`src/data/exhibitors.ts`)

`EXHIBITOR_RECORDS` 배열에 한 건을 추가하면 부스 발견과 루트 계산에 반영됩니다. 세션 목록과는 별도입니다.

| 구분 | 필수 항목 | 규칙 |
|---|---|---|
| `facts` (공식 사실) | `id`(영소문자·숫자·하이픈), `name`, `eventYear: 2027`, `products[]`(전시 제품·기술 + `sourceIds`), `sources[]` | 출처마다 `url`(HTTPS만), `verifiedAt`(YYYY-MM-DD), `supports`(이 출처가 뒷받침하는 사실: `participation`·`product`·`location`·`role`) |
| `facts.location` | `confirmed`면 `zone`·`hall`·`booth`(예: `#4401`)·`sourceIds` | 확인 못 했으면 `{ status: 'unconfirmed', note }`. 위치 미확인 부스는 후보로 보여도 담을 수 없고 동선에 들어가지 않음 |
| `facts.roleEvidence[]` | `role`(`buyer`·`distributor`·`validation-partner`), `basis`, `text`, `sourceIds` | 유통·구매 역할은 공식 자료가 직접 밝힌 경우(`official-statement`)만. 전시·기술 시연(`exhibit`)은 검증 환경 보유 근거로만 인정 |
| `operator` (운영자 해석) | `productLinks[]`(고객 제품 분류와 연결 이유), `nextSteps[]`, `questions.default` | 다음 단계별 질문은 `questions.demo` 등으로 추가 |

검사(`validateExhibitorRecords`)를 통과하지 못하면 화면에 확정 사실로 나오지 않습니다. 필수 항목 누락·HTTPS가 아닌 주소·확인일 오류는 그 전시사를 제외하고, 세션 일정 페이지(`ces.tech/schedule/…`)는 부스 참가·위치 근거로 쓰지 않습니다. 부스 번호·사업 관계·확인일을 추정해 넣지 마세요. 새 부스의 지도 핀 좌표는 `src/data/map.ts`의 `PIN_POSITIONS`에 `booth-{id}`로 추가할 수 있습니다(없으면 구역 중앙).

## 계산 규칙 요약

- 날짜·가용 시간·초청 전용·장소 미공개를 먼저 거르고, 고정 세션 사이에 부스(10:30~16:30 중 25분, 공식 운영시간 아님)를 배치합니다. 5시간 이상 머무는 날은 11:30~14:00에 점심·휴식 40분을 남깁니다.
- 비교 순서: 필수 목표 충족 → 역할·목적·주제 → 비용·이동. 관점은 목적 우선 / 비용 절감 / 이동 최소이며, 같은 활동 조합은 한 번만 계산합니다(순서만 바꾼 복제안 없음). 필수 목표를 포기한 안은 ‘부분 충족 대안’으로만 표시합니다.
- 부스 후보: ① 전시 제품·기술이 고객 제품 분류와 연결되고 ② 요청한 상대 유형을 공식 자료로 확인한 전시사만 통과합니다. 통과한 후보끼리 고객이 원하는 다음 단계로 순서를 정합니다. 기업명 일치·업종은 통과 조건이 아닙니다. 근거가 없으면 ‘검증된 후보 부족’과 확인하지 못한 근거를 한 줄로 보입니다.
- 부스는 부스 선택 화면에서 담은 것만 루트에 넣습니다(자동으로 끼워 넣지 않음). 제외한 부스는 어디에도 넣지 않고, 같은 회사의 필수 발표는 유지합니다. 목적을 바꿔 근거가 사라진 이전 선택은 자동으로 뺍니다.
- 유료 트랙은 지정한 활동에만 넣습니다(자동 추천으로 업셀하지 않음). 세션 수가 아니라 **서로 다른 유료 트랙 수**로 패스를 정합니다: 0개 Standard, 1~2개 Standard+트랙 vs Premium, 3개 이상 Premium.
- 보유 패스는 다시 청구하지 않고 ‘패스 정가’와 ‘지금부터의 추가 지출’을 나눕니다. 대표단 혜택은 ‘확보’일 때만 조건부(Standard 무료, Premium 25% 할인)로 반영하고, 이미 등록한 패스에는 소급하지 않습니다.
- 교통·식비는 입력한 값만 더하고, 비우면 ‘미산정’입니다. 항공·숙박·서비스 수수료는 포함하지 않습니다. 입장 예산과는 입장비만 비교합니다.

## 폰트

Poppins(영문·수치)와 Pretendard(한글)는 모두 SIL OFL 1.1이지만, 구현 환경이 오프라인이라 파일을 포함하지 못했습니다.
라이선스 파일과 함께 woff2를 `public/fonts/`에 넣으면(`PretendardVariable.woff2`, `Poppins-Regular.woff2`, `Poppins-SemiBold.woff2`, `Poppins-Bold.woff2` 등) 빌드가 자동으로 포함합니다.
파일이 없으면 설치된 글꼴(local) → 시스템 한글 고딕 순으로 대체되어 레이아웃은 유지됩니다. 표의 숫자 열은 tnum을 지원하는 Pretendard를 앞에 둡니다.

## 개인정보

입력은 현재 탭의 `sessionStorage`에만 저장합니다. 제품명은 화면·메모 표시에만 쓰고 추천 판단에 쓰지 않습니다. 서버 전송, 분석 로그, URL 파라미터, localStorage를 쓰지 않습니다. 전화·이메일·내부 자료는 받지 않습니다. ‘입력 지우기’로 모두 삭제합니다.

## 이번 버전에 없는 것

다일·다인 통합 최적화, CES 전체 자동 수집, 실시간 좌석·도보시간·혼잡도, 로그인·팀 공유·서버 저장, CRM·메일 발송, 상담 접수·미팅 예약, 결제·여행·숙박·식당, 투자 심사, 다른 박람회.
