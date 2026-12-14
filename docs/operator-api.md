# CES 신청과 운영자 검토 API v1

독립 브랜치 codex/ces-operator · 기준 d1c539b. 고객 화면에서는 src/api/contracts.ts의 Profile 구조와 src/api/client.ts의 호출부를 사용합니다. 운영자 서버는 같은 주소의 /api/v1에 응답합니다. 서버 모드에서 확인할 수 없는 권한은 닫힌 상태로 처리합니다.

| 메서드와 경로 | 입력 | 응답 |
|---|---|---|
| POST /auth/otp | email, portal(customer 또는 operator) | challengeId. 계정 존재 여부를 공개하지 않습니다. |
| POST /auth/verify | challengeId, code, portal, 운영자는 password 추가 | 인증 쿠키 발급 |
| POST /auth/logout | portal | 세션 폐기 |
| GET /me | 고객 쿠키 | id, email, application 또는 null |
| GET /access | 고객 쿠키 | 현재 승인된 신청 ID와 제출본 번호. 미승인 403 |
| POST /applications | editionId, profile, expectedRevision 0 | 최초 제출본 |
| POST /applications/{id}/versions | editionId, profile, expectedRevision | 새 제출본 및 현재 상태 |
| POST /applications/{id}/withdraw | expectedRevision | 철회 내역 |
| GET /admin/applications | 운영자 쿠키 | 담당자 이메일과 신청 요약 목록 |
| GET /admin/applications/{id} | 운영자 쿠키 | 전체 제출본, 처리자와 메일 처리 상태 |
| POST /admin/applications/{id}/decisions | expectedRevision, decision, fields, customerMessage | 갱신된 검토 파일 |
| POST /admin/applications/{id}/retry | expectedRevision | 현재 안내 메일의 발송 재시도 |

신청·재제출·철회·심사 요청은 Idempotency-Key에 요청별 UUID를 붙입니다. 응답이 유실되면 같은 내용과 키로 재시도합니다. 다른 요청에 기존 키를 재사용하거나 동시에 수정하면 409입니다. 모든 POST는 같은 출처에서 JSON으로 전송합니다. 오류는 code, message 및 선택적 field를 반환합니다. 401은 재인증, 403은 권한 확인, 404는 접근할 수 없는 신청, 422는 입력 수정, 429는 재시도 대기를 뜻합니다.

- version은 제출 횟수, revision은 제출과 심사 등 모든 상태 변경 횟수입니다. 담당자 두 명이 동시에 처리해도 하나만 반영합니다.
- pending → revise / hold / approved / rejected. hold는 재검토할 수 있습니다. revise는 고객이 보완 제출해야 합니다. pending·revise·hold는 철회할 수 있습니다. withdrawn은 재신청, approved는 기업 정보 수정 후 재승인, rejected는 종결입니다.
- 예시 심사 본문은 `{"expectedRevision":1,"decision":"revise","fields":["businesses"],"customerMessage":"주력 품목을 확인하십시오."}`입니다. fields는 제출본의 항목명이며 담당자와 처리일은 서버에서 기록합니다.
- 1차는 계정별로 CES 2027 신청 한 건을 관리합니다. 기업명으로 기존 기업에 가입시키지 않습니다. 같은 기업의 다른 사용자 초대와 기업 통합은 후속 기업 관리 범위입니다.
- 공개 예시와 서버 데이터는 분리합니다. 설문은 승인된 Profile.businesses를 사용하고 기존 CesRequest를 생성합니다. 추천 결과·상담·투자 메모·자료 변경 API는 후속 단계입니다. 이 단계의 신청 서버에는 해당 값을 전송하지 않습니다.

## 로컬 검수 절차

1. Node.js 24 이상, TypeScript 5.9 계열을 준비합니다. 저장소의 일반 정적 화면은 기존 Node.js 버전 정책을 유지합니다. 로컬 접수 서버는 Node 내장 SQLite와 타입 제거 기능을 사용합니다.
2. 운영자 전용 작업 폴더에서 `npm run operator:staff -- reviewer@example.org`를 실행해 검수 담당자의 비밀번호를 두 번 입력합니다. 이 명령으로 다시 설정하면 그 담당자의 이전 운영자 로그인이 만료됩니다. `npm run operator:staff -- reviewer@example.org --revoke`로 권한을 회수합니다. 관리 명령은 이 컴퓨터의 관리 담당자만 사용할 수 있게 합니다.
3. `npm run operator`를 실행합니다. 127.0.0.1의 47827번 포트에서만 접속할 수 있습니다. 다른 포트가 필요하면 PORT 값을 지정합니다. 이 버전은 가상 정보로 검수합니다.
4. 고객은 /apply에서 예시 업무 이메일로 인증번호를 요청합니다. Finder에서 이 작업 폴더의 숨김 폴더 `.local-operator/mail`을 열고 최신 login 파일에 표시된 8자리 번호를 입력합니다. 주소와 수신 대상은 파일에 있습니다. 새 번호를 받으면 이전 번호가 만료됩니다. 고객과 담당자가 각자 다른 브라우저에서 검수합니다.
5. 담당자는 /operator에서 등록한 이메일로 받은 로컬 번호와 설정한 비밀번호를 입력합니다. 신청 → 보완 요청 → 재제출 → 이전 신청서 확인 → 승인 순으로 확인합니다. 승인 후 고객이 새 브라우저에서 로그인하여 방문 조건을 열 수 있어야 합니다. 담당자의 보완 안내와 심사 결과는 신청 내역에서 확인합니다.
6. 운영자 처리 내역에서 메일 상태를 확인합니다. decision 파일이 로컬 전달 결과입니다. 승인 안내가 실패해도 승인은 유효합니다. 실패 시 30초와 60초 간격으로 재시도한 뒤 ‘메일 다시 보내기’를 제공합니다. 새 심사가 끝난 신청의 이전 대기 메일은 취소됩니다. 같은 이벤트의 재전달은 같은 파일을 갱신합니다. OTP는 만료 시간이 짧아 오류 발생 시 새 번호를 요청합니다.

## 데이터와 배포 경계

- 이메일 인증은 5분, 최대 5회 시도입니다. 고객 로그인은 8시간, 담당자는 1시간 유효합니다. 로컬 인증번호 파일은 인증 성공 또는 만료 시 정리합니다. 메일함은 서버가 파일로만 기록하며 브라우저 조회 API가 없습니다. 이 컴퓨터의 파일에 접근하는 사람은 검수용 메일도 볼 수 있습니다.
- SQLite 파일은 `.local-operator/applications.sqlite`입니다. 상태 변경과 메일 대기 내역을 한 번에 기록합니다. 프로필과 복수 사업은 제출본에 보존하며 승인 당시와 이후의 정보를 구분합니다. 운영자 계정과 발송 기록은 고객 응답에서 제외합니다. 고객 인증과 운영자 인증은 독립적입니다. 승인 전용 경로는 /access에서 현재 고객의 승인된 제출본을 조회한 뒤 엽니다. 설문과 방문안은 아직 해당 탭과 제출본 기준으로만 보관합니다.
- API·운영자 코드는 이 브랜치에 두고, 행사 원장과 추천 규칙은 기존 데이터·엔진 브랜치를 기준으로 삼습니다. 공개 예시는 고객 신청 권한과 무관합니다. 별도 운영 서버로 전환할 때는 공개 시연 경로, 예시 계정, 개발용 메일함을 분리하고 실제 메일 공급자·직원 다중 인증·HTTPS 보안 쿠키·관리형 DB·보관 및 삭제 정책·복구 시험을 적용합니다. 현재 서버는 외부 공개용이 아닙니다.
- UI 세션은 기존 `src/ui/applicant.ts`의 신청 양식을 공용으로 사용합니다. 인증 시 API가 검증한 이메일을 잠그고 `src/ui/applicationPortal.ts`에서 신청 수정과 제출을 연결합니다. `src/api/routes.ts`는 접근 확인과 화면 선택을, `src/operator/board.ts`는 운영자 전용 심사를 담당합니다. 별도 체험용 운영 화면은 `src/operator/demo.ts`에 있습니다.

## 검증 방법

- `npm run operator:test`는 임시 DB에서 인증, 권한 회수, 신청 격리, 재시도, 동시 심사, 재시작, 발송 실패와 복구를 확인합니다.
- `npm run build` 후 기존 브라우저 검증 환경의 PLAYWRIGHT_CORE와 CHROME_PATH로 `npm run operator:e2e`를 실행합니다. 1440·390·320px에서 고객과 운영자, 재접속 고객을 각각 분리합니다. 별도 임시 DB와 가상 메일을 사용합니다.
- `npm run typecheck`, `npm test`, `npm run e2e`로 기존 체험판과 엔진도 확인합니다. 기본 체험판 검증과 별도로 운영자 검증 두 명령을 실행하십시오.
