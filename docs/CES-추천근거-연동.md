# CES 2027 추천 근거 연동 · 데이터·운영자 보드 인계

2026-12-14 · 엔진 규칙 2026-12-14.3 · 기존 원장 기준 8481d23

## 데이터 세션에서 전달할 값

기존 전시 등록 ID와 회차 ID, reviewed_products, business_role_evidence, occurrence_refs를 유지합니다. 기존 생성기는 제품 코드를 전달하고 역할 설명을 한 건만 출력합니다. 엔진은 다음 선택 필드를 읽을 수 있습니다. 실제 원장과 생성기에 이 필드를 전달하는 작업은 데이터 세션에서 진행합니다.

| 원장 제안 | 기존 생성물에 추가할 필드 | 처리 |
|---|---|---|
| 기업근거.json의 companies[].reviewed_capabilities | companyFacts.ts의 companies[].reviewedCapabilities | 검토한 역할 배열을 전달합니다. 미입력은 기존 분류를 사용합니다. 빈 배열은 이전 역할을 모두 철회합니다. |
| 입장상품과할인.json의 tracks[].name | passFacts.ts의 passFacts.trackNames | 현행 판매 상품명 전체를 문자열 배열로 전달합니다. 생략한 이전 자료에만 8481d23의 19개 상품을 사용합니다. |
| 방문활동.json의 검증한 상품명과 근거 | programFacts.ts의 각 회차에 trackProduct와 trackEvidence | 생략 시 일정명과 판매명이 정확히 일치할 때만 연결합니다. null은 명시적 보류입니다. 서로 다른 명칭을 연결할 때는 판매 목록에 있는 이름과 출처·문단·확인일이 모두 필요합니다. |

기업별 역할 한 건의 **가상 형식 예시**입니다. 원장에 실제로 등록할 때는 검토된 사실만 사용합니다.

```json
{
  "goal": "distribute",
  "products": ["audio"],
  "markets": ["미국"],
  "supportingRole": false,
  "question": "미국에서 취급하는 타사 음성 제품의 범위는 어디까지입니까?",
  "evidence": {
    "text": "검증용 가상 기업의 미국 내 타사 음성 제품 판매 대행 근거",
    "source": "https://example.org/fixture",
    "section": "취급 지역 표 2행",
    "checked": "2026-12-14"
  }
}
```

- 한 행은 한 역할과 동일한 근거가 적용되는 제품·시장 조합입니다. 미국 오디오 유통과 일본 광학 부품 구매는 두 행입니다. 원장 내부의 checked_at은 출력 시 checked로 바꿔 YYYY-MM-DD로 제공합니다. 회사명·본사 국가·주제 일치만으로 역할을 입력하지 않습니다.
- 필수값은 goal, products, question, evidence의 네 항목입니다. goal은 explore(제품 탐색), compare(동종 비교), integrate(통합), validate(시험·인증), distribute(타사 판매 대행), buy(구매·도입), co-develop(공동 개발), license(사용권 협의), contract(생산 위탁 고객)를 사용합니다. 고객이 자기 기술을 공급하는 supply는 상대의 buy와 대조합니다. 제품은 cesChoices.targets의 키를 사용합니다.
- markets, standards, uses, profileItems는 각각 시장, 규격, 사용 환경, 비교 가능한 공통 신청 품목 번호 배열입니다. 고객이 지정한 조건은 한 행 안에서 함께 확인되어야 합니다. 국가 표기는 설문값과 일치시킵니다. 관련 제품은 relatedProducts, 간접 지원만 가능한 경우 supportingRole을 true로 표시합니다. 검토 전 행은 공개 출력에서 제외합니다.
- 등록과 발표의 연결을 검토한 후 역할까지 뒷받침하는 회차만 occurrenceIds에 CES27-… 원장 ID로 넣습니다. 프로그램 회차의 registrations에도 해당 기업 ID가 있어야 합니다. 역할의 회차가 비어 있으면 해당 역할로는 공개 부스만 후보가 됩니다. 일반 제품 탐색의 기존 등록·발표 연결은 유지합니다. 미팅 수락, 시연, 구매 의향은 별도 판단입니다.
- 기존 하드코딩 기업을 전환할 때는 제품과 역할을 함께 이관합니다. reviewedCapabilities를 전달하는 기업은 이전 기업별 하드코딩을 사용하지 않습니다. 역할 일부를 철회할 때는 남은 역할 전체를, 마지막 역할까지 철회할 때는 []를 명시합니다. reviewed_products가 남아 있으면 일반 제품 탐색은 유지됩니다.
- trackEvidence는 source, section, checked를 사용합니다. Smart Home 네 회차와 CONNECTIONS Summit의 동일성이 확인되기 전에는 trackProduct를 null로 둡니다. Premium 포함은 해당 회차의 premiumExtra 근거로 별도 판정합니다. 개별 상품 미확인은 pass.pendingTrackIds에 활동 ID로 남고, 보유 상품 차감·세 번째 트랙 전환·손익분기 계산에서 제외합니다.

## 운영자 보드와 저장안

- 검토할 때 등록 ID, 역할, 제품, 적용 시장, 근거 위치·확인일, 회차 ID를 한 행에 표시합니다. 데이터 추가·변경·철회 전후에 동일 의뢰로 우선 기업, 보류 사유, 활동 ID, 입장비, 권고 ID 변화를 비교합니다. 내부 상담 메모·투자 관심도는 공개 근거로 내보내지 않습니다.
- 저장할 때 requestId, 원래 입력, version 전체, 선택한 plans[].id, 일정·가격·근거와 검토 상태를 함께 보존합니다. ledger는 원장 기준 커밋이며 snapshot은 실제 계산 자료의 변경 감지용 값입니다. 같은 날의 수정·삭제·재배정도 감지합니다. 보안 서명 용도로 사용하지 않습니다.
- 기존 planCesRequest 호출 형식을 유지합니다. 이전 규칙 또는 자료로 저장된 version을 넘기면 재선택 안내가 발생합니다. 기존 결과를 먼저 열람하고 최신 조건을 확인한 다음 새 의뢰로 계산합니다. 과거 선택을 새 부스 번호에 자동 연결하지 않습니다. 저장본 보존과 사용자 확인은 운영·고객 화면에서 처리합니다.
- 데이터 생성 후 동일한 기업이 여러 역할과 국가에 등장하는 사례, 철회한 기업, 판매 상품 연결 보류·확정 사례를 검수합니다. 엔진 브랜치에서 npm run typecheck 및 npm test를 실행합니다. 관련 검사는 tests/ledgerContract.test.ts에 있습니다.
