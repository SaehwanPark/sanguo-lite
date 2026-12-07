# Epic #179 통합 플레이 경험 감사 보고

- 기준 커밋: `1f87cb5f3d57510eb47edaac892b2bffecfebbac` (v1.52.0)
- 대상 작업군: [#174 A(장수 재평가)](https://github.com/SaehwanPark/sanguo-lite/issues/174) · [#175 B(승전 사기/민심 분리)](https://github.com/SaehwanPark/sanguo-lite/issues/175) · [#176 C(패널/초대 책사/어전회의 UX)](https://github.com/SaehwanPark/sanguo-lite/issues/176) · [#177 D(계약형 휴전/최후통첩/영토 할양)](https://github.com/SaehwanPark/sanguo-lite/issues/177) · [#178 E(목적 중심 결재/위험 분석)](https://github.com/SaehwanPark/sanguo-lite/issues/178)

## 1. 통합 MCP 3전역 회귀 감사 (24턴)

| 전역 | 세력 | 난이도 | 시드 | 도달 시점 | 최종 도시 | 상태 | 리플레이 일치 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `scen_coalition_realm_190` | `fac_cao` | `easy` | `1901` | 191/5 | 4 | `strategy` | `true` |
| `scen_coalition_realm_190` | `fac_sun_jian` | `normal` | `1902` | 191/8 | 0 | `ended` | `true` |
| `scen_guandu_realm_200` | `fac_cao` | `normal` | `2001` | 201/10 | 8 | `strategy` | `true` |
| `scen_guandu_realm_200` | `fac_zhang_lu` | `easy` | `2002` | 201/8 | 2 | `strategy` | `true` |
| `scen_red_cliffs_realm_208` | `fac_liu_bei` | `normal` | `2081` | 209/1 | 0 | `ended` | `true` |
| `scen_red_cliffs_realm_208` | `fac_sun_quan` | `hard` | `2082` | 210/4 | 4 | `strategy` | `true` |

- 구조 실패·불법 명령·월 진행 교착·리플레이 불일치: **0건**
- 비유명 약소 세력(`fac_zhang_lu`)이 2도시로 성장해 성장 경로 훼손 없음 확인.

## 2. 영역별 계약·시각 검증 요약

- **A (#174)**: `han-generals-v2.json` 277명 전수 재평가([근거 기록](../data/generals-reevaluation-v2.md)), 구 `han-generals-v1.json` 리플레이 100% 보존(`generals-v2.test.mjs`).
- **B (#175)**: `moraleTransferRulesVersion: 1`에서 단일/편성 점령 시 생존군 가중평균 사기 이전, 무혈 0보너스, 고손실 페널티, `civicMorale` 분리(`morale-transfer.test.mjs`).
- **C (#176)**: 헤드리스 Chrome CDP 검증에서 `1280×800`(우측 448px, overflow 0) 및 `1920×1080`(우측 674px, overflow 0), `initial-advisor-dialog` 열기/취소/확정 및 `initialAdvisorId` 리플레이 일치 확인(`initial-advisor-and-council.test.mjs`).
- **D (#177)**: `diplomaticContractRulesVersion: 1` 계약형 휴전·최후통첩·인접 비수도 도시 할양 100% 결정론적 이행, 개정 충돌 방지, 장수 안전 재배치, AI 응답 및 MCP 리플레이 감사 통과(`diplomatic-contracts.test.mjs`).
- **E (#178)**: `assessDecisionRisks`의 노출 수비·보급선 단절·군량 부족 탐지, 비공개 상태 미노출, 안전 출진 시 위험란 생략 및 동일 목표 휴전 대안 제거 검증(`decision-risks-and-goals.test.mjs`).
