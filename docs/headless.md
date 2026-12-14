# 다른 행사에서 방문 추천 엔진 사용하기

`npm run build:headless`로 **`dist-headless/`** 폴더를 만듭니다. 이 폴더 하나에 자바스크립트 모듈과 TypeScript 타입 선언이 들어 있습니다. 필요할 때 다른 Node.js 20 이상 프로젝트로 복사하고, 그 프로젝트에서 `npm install --offline ./dist-headless`로 연결합니다. 브라우저·서버·CES 명부 설치가 필요하지 않습니다.

## 첫 실행

아래 예시는 검수용 가상 행사입니다. 새 프로젝트에 `example.mjs`로 저장하고 `node example.mjs`를 실행합니다.

```js
import { createCatalogPlanner, planEvent } from 'event-visit-planner';

const editionId = 'example-2027', version = '1', date = '2027-06-15';
const planner = createCatalogPlanner({
  companies: { edition: editionId, version, registrations: [], vocabulary: {} },
  dates: [date], timezone: 'Asia/Seoul', currency: 'KRW',
  sources: [{ id: 'guide', url: 'https://example.org/guide', section: '가상 입장표·시간표', asOf: '2027-06-01' }],
  passes: [{ id: 'day', name: '하루 입장권',
    sales: [{ from: '2027-06-01', through: date, amount: 20000, sourceId: 'guide' }] }],
  places: [{ id: 'room-a', name: '발표실 A', sourceId: 'guide' }], legs: [],
  activities: [{ id: 'talk', name: '공개 발표', date, companyIds: [], placeId: 'room-a',
    timing: { kind: 'fixed', start: 540, end: 570 }, admission: ['day'], approvalRequired: false, sourceId: 'guide' }],
});

const result = planEvent(planner, {
  editionId, version, date, registrationDate: '2027-06-08',
  window: { start: 540, end: 600 },
  company: { goal: 'explore', product: '', description: '' },
  targets: [{ id: 'talk', priority: 'must' }],
  heldPassIds: ['day'], budget: { currency: 'KRW', amount: 0 },
});
const chosen = result.plans.find(p => p.id === result.recommendedPlanId);
console.log(chosen.price.confirmedUpper, result.currency, chosen.schedule.stops.map(s => s.id));
// 0 KRW [ 'talk' ]
```

## 행사 자료를 넣을 때

- 의뢰의 개최 회차와 자료 버전은 명부와 일치해야 합니다. 기업의 제품·거래 역할·시장 근거를 등록하고, 해당 회차의 참가 기업 ID를 실제 방문 활동에 연결합니다. 제외 기업은 `회차/기업ID`, 방문 활동·패스·장소는 해당 회차 안의 ID를 사용합니다.
- 방문일 하루, 현지 자정 기준 분 단위로 입력합니다. 예컨대 오전 9시는 540입니다. 고정 회차에는 시작·종료를, 부스처럼 시각을 선택할 수 있는 활동에는 운영시간과 체류 분수를 입력합니다. 장소 ID 하나는 실제 한 지점입니다. 서로 다른 장소를 연결하려면 해당 날짜·방향의 전체 이동시간과 근거가 필요합니다.
- 기본 구매 비교는 보유 패스와 추가로 살 수 있는 개별 패스를 다룹니다. 절대 예산에는 행사 통화를 씁니다. 미확인 가격은 `null`로, 별도 승인이 필요한 활동은 `approvalRequired`로 표시합니다. 조합 할인이나 업그레이드는 아래와 같이 해당 행사의 계산 규칙을 연결합니다.
- 일정 계산은 출발 장소가 지정되지 않은 하루 방문 기준입니다. 유동적인 부스가 많아 탐색 범위를 제한한 안은 `schedule.searchLimited`를 확인합니다. 자료 버전이 바뀌면 새 자료로 `createCatalogPlanner`를 다시 호출합니다.

## 묶음 상품이나 특수 할인이 있는 행사

`createCatalogPlanner(catalog, { additionalOffers(catalog, request) { /* … */ } })`로 행사별 추가 구매안을 공급할 수 있습니다. 함수는 판매 기간, 고객의 보유 상품과 적용 자격을 확인한 뒤 유효한 구매안의 배열을 반환합니다. 각 항목은 `{ id, name, passIds, amount, sourceId }`입니다. `passIds`는 이번 구매로 새로 확보하는 패스 ID 배열, `amount`는 보유분을 제외하고 지금 추가로 내야 할 **전체 금액**입니다. 정산액 미확인은 `null`로 둡니다. 개별 패스와 보유분으로만 방문하는 안도 함께 비교합니다.

## 가격 미확인과 여러 날의 권리 · 0.4

판매 구간과 행사별 추가 구매안에 amount를 null로 주면 가격 확인 대상으로 둡니다. 확인된 기본 금액이 있으면 knownLower, 그보다 반드시 더 지불한다는 근거가 있으면 positiveFee를 true로 전달합니다. 금액 하한이 예산과 같고 추가 지출이 필수라면 상한 초과입니다. 확정 안보다 직접 선택을 더 충족하지 못하고 자동 방문 수도 적은 미정 가격 안은 확정 권고를 막지 않습니다.

planDailyPassTrip의 세 번째 인자에는 날짜별 EventRules를 전달할 수 있습니다. 여러 날 같은 장소와 기업 등록 조합의 유연 부스는 자동으로 한 번 배정합니다. 직접 지정한 날짜별 목표와 시각이 고정된 회차는 각자 보존합니다. 행사 전체 상품은 allocateTrip에서 견적합니다.

0.4.1부터 하루권의 단일일·복수일 계산이 동일한 가격 보류 규칙을 사용합니다. 필수·주목적을 충족하는 미확인 조합이 동등한 방문 기회를 제공하고 가격 하한이 더 낮다면 recommendedPlanId와 전체 확정 금액을 비워 둡니다. 일자별 alternatives에서 정가 구매안도 함께 확인합니다.

## 결과 해석

버전 0.3부터 필수 방문이 빠지거나 미확인 금액이 구매 결론을 바꿀 수 있으면 `recommendedPlanId`가 비어 있습니다. 검토할 일정은 `previewPlanId`로 찾아 `missedMust`와 함께 표시합니다. 기업 접점이 주목적이면 `requireCompanyVisit: true`를 지정합니다. `deniedActivityIds`로 거절된 회차를 제외합니다.

`planDailyPassTrip(catalog, request)`은 날짜마다 독립적으로 판매하는 하루권 전용입니다. 단일일 의뢰의 date, window, heldPassIds 세 필드를 같은 필드의 배열인 `days`로 교체합니다. 방문 목표와 예산은 출장 단위이며 회차마다 고유한 날짜와 ID가 필요합니다. `days[].plan`은 사용한 날의 단일 구매안이고 `confirmedTotal`은 확인된 합계입니다. 여러 날 유효한 권리와 묶음 할인은 `allocateTrip`에서 전체 방문에 대한 행사별 견적 함수를 전달합니다. `scripts/verify-headless.mjs`를 별도 설치 프로젝트로 복사해 두 가상 행사를 대조할 수 있습니다.

`omitted`에는 제외한 활동과 사유가 들어 있습니다. `movement-unverified`이면 `missingLegs`의 출발지·도착지 사이 이동시간을 확인해야 합니다. 자료에 배차 간격만 있다면 구간 소요시간을 입력하지 마십시오. 같은 장소 ID는 같은 실제 지점을 뜻합니다. 진행 중인 승인 요청은 `approvedActivityIds`에서 제외합니다. 한 회차의 `admission`에 여러 패스를 나열하면 그중 하나로 입장할 수 있다는 뜻입니다.

## 기존 CES 결과 대조

저장소 안에서는 `src/events/ces2027/headless.ts`의 `ces2027Planner`를 선택해 `planEvent(ces2027Planner, { editionId: 'ces-2027', brief })`로 호출합니다. `brief`는 기존 CES 의뢰 타입입니다. 사이트의 입력 검사와 추천 함수를 그대로 거쳐 기존 결과를 반환합니다. 이 CES 전용 연결 코드는 사이트 저장소에서 사용합니다. 별도 행사로 전달하는 `dist-headless/`는 공통 코드만 담습니다.

공통 패키지의 `allocateTrip`은 후보마다 방문 가능한 날짜를 받아, 하루 일정이 성립하는지와 출장 전체의 구매 조건을 행사 연결부에 확인하며 날짜별로 한 번씩 배치합니다. 단일 날짜용 `createCatalogPlanner`와 별도로 호출할 수 있습니다. CES 연결 예시와 UI 필드는 소스 저장소의 `docs/CES-복수일-UI-인계.md`에 있습니다.

## 여러 날의 입장권과 우선순위

`allocateTrip(dayCount, candidates, fits, costOrder)`의 가격 함수는 `costOrder(ids, days)`로 호출됩니다. `ids`는 출장 전체의 활동 번호이며 `days[i]`에는 방문일 순서에 따른 해당 날짜의 활동 번호가 들어 있습니다. 날짜별 입장권을 계산할 때는 제안된 날짜별 배치를 사용합니다. 기존의 `costOrder(ids)`도 사용할 수 있습니다. 반환값은 낮은 값부터 비교할 숫자 배열입니다. 이후 활동을 더해도 구매할 수 없는 경우에만 `null`로 그 조합을 제외합니다.

필수·선택 방문 수가 각각 같은 경우 직접 선택한 활동의 `objectiveRank`가 1인 목적부터 우선합니다. 순위를 생략한 활동은 순위가 지정된 활동 다음으로 비교합니다. 중간 조합을 128개로 제한한 결과는 `searchLimited`가 참입니다.

`createCatalogPlanner`는 생성 시 행사 원장을 복사하며 호출별 결과도 독립적으로 반환합니다. 가격이나 시간표를 갱신할 때 새 버전의 원장으로 계산기를 다시 생성하십시오.
