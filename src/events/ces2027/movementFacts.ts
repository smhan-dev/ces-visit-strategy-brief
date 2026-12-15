// 검증 경로 및 목적지 원장에서 생성합니다.
import type { SurveyBooth, SurveyEdge } from './movement.js';
export const surveyChecked = "2026-12-07";
export const surveyBooths: SurveyBooth[] = [
  {
    "id": "ces27-booth-0014V00002uhYySQAU-NN-1-3061",
    "name": "Swift Navigation",
    "number": "3061",
    "site": "LVCC, West Hall and Diamond Lot",
    "zone": "lvcc-west",
    "map": "https://exhibitors.ces.tech/8_0/floorplan/?hallID=NN&level=1",
    "source": "https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=0014V00002uhYySQAU"
  },
  {
    "id": "ces27-booth-0013000001Mf9qLAAR-NN-1-3067",
    "name": "Uber Technologies, Inc.",
    "number": "3067",
    "site": "LVCC, West Hall and Diamond Lot",
    "zone": "lvcc-west",
    "map": "https://exhibitors.ces.tech/8_0/floorplan/?hallID=NN&level=1",
    "source": "https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=0013000001Mf9qLAAR"
  },
  {
    "id": "ces27-booth-0013000001NBPgYAAX-B-1-20154",
    "name": "Insta360",
    "number": "20154",
    "site": "LVCC, Central Hall",
    "zone": "LVCC Central Hall",
    "map": "https://exhibitors.ces.tech/8_0/floorplan/?hallID=B&level=1",
    "source": "https://exhibitors.ces.tech/8_0/exhibitor/exhibitor-details.cfm?exhid=0013000001NBPgYAAX"
  }
];
export const surveyEdges: SurveyEdge[] = [
  {
    "from": "ces27-booth-0014V00002uhYySQAU-NN-1-3061",
    "to": "ces27-booth-0013000001Mf9qLAAR-NN-1-3067",
    "date": null,
    "steps": [
      {
        "mode": "도보",
        "text": "3061의 3067을 향한 경계 중간 → 맞은편 3067의 경계",
        "note": "도면상 두 부스 경계 사이 약 6.1m. 실제 출입면과 보행시간은 미확인입니다.",
        "sources": [
          "https://www.freemanco.com/forms/543082/lvcc_westhall_move-in.pdf"
        ]
      }
    ],
    "minutes": null,
    "durationSource": null,
    "checked": "2026-12-07"
  },
  {
    "from": "ces27-booth-0014V00002uhYySQAU-NN-1-3061",
    "to": "ces27-booth-0013000001NBPgYAAX-B-1-20154",
    "date": null,
    "steps": [
      {
        "mode": "도보",
        "text": "3061 → West Hall 로비 → Loop West Station",
        "note": "",
        "sources": [
          "https://www.ces.tech/explore-ces/maps-and-locations/lvcc-campus/"
        ]
      },
      {
        "mode": "Loop",
        "text": "West Station → Central 쪽 하차",
        "note": "일반 탑승 구간 참고값 약 2분. LVCVA의 West Hall ↔ North/Central Hall 일반 비교. 개별 승하차 지점·대기·부스 접근시간 미포함.",
        "sources": [
          "https://www.lvcva.com/lvcc-loop/"
        ]
      },
      {
        "mode": "도보",
        "text": "Central 쪽 하차 → Central Hall → 20154",
        "note": "Central 2 Entrance의 전시장 안쪽에 20154가 인접. 역에서 해당 문까지의 시간은 미확인.",
        "sources": [
          "https://www.freemanco.com/forms/543082/lvcc_centralhall_move-in.pdf"
        ]
      },
      {
        "mode": "도보 대안",
        "text": "도보 대안 · West Hall의 To North Hall 표지 → West Connector 연결통로 → North 방면 → Grand Lobby 및 Central Hall → 20154",
        "note": "부스 출입면·통로 개방·계단 없는 연속 경로와 전체 거리 미검증.",
        "sources": [
          "https://www.freemanco.com/forms/543082/lvcc_westhall_move-in.pdf",
          "https://www.ces.tech/explore-ces/maps-and-locations/lvcc-campus/",
          "https://www.freemanco.com/forms/543082/lvcc_centralhall_move-in.pdf"
        ]
      }
    ],
    "minutes": null,
    "durationSource": null,
    "checked": "2026-12-07"
  },
  {
    "from": "ces27-booth-0013000001NBPgYAAX-B-1-20154",
    "to": "CES27-8e2bc83576d41861",
    "date": "2027-01-07",
    "steps": [
      {
        "mode": "도보",
        "text": "20154 → Central 2 Entrance(홀과 로비 사이) → Central Plaza의 9번 셔틀 승차 구역",
        "note": "Freeman 도면에서 50×50ft 20154가 Central 2 Entrance와 인접함을 확인. 홀 입구와 옥외 셔틀 승차점은 다른 지점.",
        "sources": [
          "https://www.ces.tech/explore-ces/maps-and-locations/lvcc-campus/",
          "https://www.freemanco.com/forms/543082/lvcc_centralhall_move-in.pdf"
        ]
      },
      {
        "mode": "셔틀",
        "text": "9번 Tech Express → Venetian Expo, Sands Ave.",
        "note": "",
        "sources": [
          "https://www.ces.tech/attendee-guides/transportation/"
        ]
      },
      {
        "mode": "도보·층간 이동",
        "text": "Sands Ave. 도로변 → Venetian 회의동 4층 → Marcello 4404",
        "note": "시설 도면에서 4404와 4층 엘리베이터·에스컬레이터 표기 확인. 하차 베이·도로변부터 승강기까지의 연결 및 좌석까지 거리 미확인.",
        "sources": [
          "https://www.venetianlasvegas.com/meetings/planning/spaces/expo-halls/expo-map-floor-plan.html",
          "https://www.venetianlasvegas.com/adobe/dynamicmedia/deliver/dm-aid--e92265ab-dfa9-49ea-b349-e9687f65fa45/level-4-1.png"
        ]
      }
    ],
    "minutes": null,
    "durationSource": null,
    "checked": "2026-12-07"
  }
];
