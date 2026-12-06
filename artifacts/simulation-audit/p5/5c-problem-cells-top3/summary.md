# 책사 지력·난이도 밸런스 감사 리포트 (diagnostic)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 / 최대 168개월, 시드 17400..17409 (10판/셀, 총 30판), 소요 65.9s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 476bfd964dcd7e4edbf1b6d1572756e0e9c909d3
- 작업 diff SHA-256: dd6533000145eea743d90a4e966ca08cd06415b4365eddf8453ca7cd3f26920e, 설정 SHA-256: 73f180dff9ea1471ed7b547ba723e4664686305effa67e69cd1e7c8c499b34fe
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=diagnostic --turns=168 --comparison-horizon=96 --seed-start=17400 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-02-config.json --cells=easy:weak:mid,normal:weak:high,normal:major:high --output=artifacts/simulation-audit/p5/5c-problem-cells-top3
- 목표 밴드 적합: **0/3**, 총 이탈 오차(Loss): `4.874`, 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - Loss 4.874 > 0.45
- 20%p 이상 역전(하드): **PASS** (0건)
- 10%p 국소 역전: **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 3건
- 구조 실패: 0건

| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| easy | weak | mid (88) | 10 | 0% | 100% | — | 2.0 | 1.21x | 96.0 | FAIL (meanGrowthMultiple=1.205, unificationRate=0) |
| normal | weak | high (97) | 10 | 0% | 100% | — | 1.4 | 1.00x | 49.9 | FAIL (meanGrowthMultiple=1.004, unificationRate=0) |
| normal | major | high (97) | 10 | 0% | 100% | — | 22.9 | 2.70x | 37.6 | FAIL (unificationRate=0) |

## 최대 horizon 최종 결과

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| easy | weak | mid | 0% | 100% | 2.0 | 1.21x |
| normal | weak | high | 0% | 0% | 0.0 | 0.00x |
| normal | major | high | 30% | 100% | 26.4 | 3.25x |
