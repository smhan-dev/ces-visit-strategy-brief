# 4차 검증 재현 방법

대상: `smhan-dev/ces-visit-strategy-brief` 커밋 `a0ee6a03e23fe60811b5fe6320327712fd7f6802` (ces-2027-development)

## 준비

```bash
git clone https://github.com/smhan-dev/ces-visit-strategy-brief.git work
cd work && git checkout a0ee6a03e23fe60811b5fe6320327712fd7f6802
mkdir verify && cp ../verify/scripts/*.ts verify/ && cp ../verify/tsconfig.verify.json .
tsc -p tsconfig.verify.json     # 출력: .verify-build/
```

TypeScript 5.9.2, Node 22에서 실행했습니다. 제품 코드는 바꾸지 않습니다.

## 스크립트

| 파일 | 내용 | 실행 |
|---|---|---|
| `p1.ts` | 중복 지정 순서, 미팅 중복, 공동관 필수·선택 | `node .verify-build/verify/p1.js` |
| `p2.ts` | 5곳 상한, 후보 상한, 보유 트랙, 교육 2개 절대 상한, 선택만 있는 절대 상한, 비정시 가용 시간, 보유 2트랙+1, 5곳 안 추가 가능, 확보 입력 조건부 회차 | `node .verify-build/verify/p2.js` |
| `p3.ts` | 필수 6개(1개 North), 후보 풀 상한, 공동관 배치 불가 표시 | `node .verify-build/verify/p3.js` |
| `p4.ts` | 합성: 이동 여유 ±1분, 비FIFO·FIFO 이동 근거, 쌍별 가능·전체 불가, 마지막 셔틀 | `node .verify-build/verify/p4.js` |
| `p5.ts` | 절대 상한 전환점 10개 시나리오, 예산 없음/$0, 트랙 수 전환, 대표단 | `node .verify-build/verify/p5.js` |
| `p6.ts` | 기타 제품 자유 입력 매칭, 상대 유형 변경 후 방문 소실, 선택 항목 입장 불가 | `node .verify-build/verify/p6.js` |
| `p7.ts` | 보조 역할 확인, 1/9 교육 추가 가능 표시 | `node .verify-build/verify/p7.js` |
| `p8.ts` | 과거 등록일 허용, 예시 의뢰 가격 | `node .verify-build/verify/p8.js` |
| `p9.ts` | 판정이 뒤집히는 최초 입력(교육 2개, 선택만, Standard 보유) | `node .verify-build/verify/p9.js` |
| `p10.ts` | 후보 상한 12개 재현 입력 | `node .verify-build/verify/p10.js` |
| `oracle.ts` | 일정 배치 전수 탐색 오라클과 `scheduleSet` 비교 | `node .verify-build/verify/oracle.js <시작값> <건수> <격자분>` |
| `invariants.ts` | 무작위 의뢰에서 같은 실행의 반환값 대조 | `node .verify-build/verify/invariants.js <시작값> <건수>` |
| `metamorph.ts` | 입력 순서 섞기·같은 우선순위 중복 지정 불변성 | `node .verify-build/verify/metamorph.js <시작값> <건수>` |
| `../mutate.mjs` | 오류 주입 62건, 기존 테스트·검증 스크립트 반응 기록, 매번 복구 | `node mutate.mjs [ID…]` (경로 상수 `W` 수정) |

사용한 시작값: oracle `1, 2, 3, 20261208`(각 6000건, 5분 격자), `7`(4000건, 1분 격자) / invariants `1, 2, 3`(각 2500건), `4242`(300건) / metamorph `77, 78`(각 800건).

`out/`에 이번 실행의 출력이 있습니다. `out/mutation-results.json`의 `failedTests`는 실패한 테스트 이름, `verifyChanged`는 출력이 기준선과 달라진 검증 스크립트입니다.
