# 책사 지력·난이도 밸런스 감사 리포트 (holdout)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 / 최대 168개월, 시드 17100..17109 (10판/셀, 총 270판), 소요 532.6s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 476bfd964dcd7e4edbf1b6d1572756e0e9c909d3
- 작업 diff SHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, 설정 SHA-256: 73f180dff9ea1471ed7b547ba723e4664686305effa67e69cd1e7c8c499b34fe
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=holdout --turns=168 --comparison-horizon=96 --seed-start=17100 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-02-config.json --output=artifacts/simulation-audit/p5/5c-holdout-candidate-02
- 목표 밴드 적합: **4/27**, 총 이탈 오차(Loss): `9.6142`, 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - Loss 9.6142 > 0.45
  - hard:major:mid unification 0% < 20%
- 20%p 이상 역전(하드): **PASS** (0건)
- 10%p 국소 역전: **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 23건
- 구조 실패: 0건

| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| easy | major | low (75) | 10 | 0% | 100% | — | 32.1 | 4.20x | 19.8 | FAIL (unificationRate=0) |
| easy | major | mid (88) | 10 | 0% | 100% | — | 38.4 | 4.58x | 15.2 | FAIL (unificationRate=0) |
| easy | major | high (97) | 10 | 0% | 100% | — | 39.0 | 4.41x | 12.5 | FAIL (unificationRate=0) |
| easy | mid | low (75) | 10 | 0% | 100% | — | 28.0 | 6.42x | 20.3 | FAIL (unificationRate=0) |
| easy | mid | mid (88) | 10 | 0% | 100% | — | 35.2 | 7.65x | 16.6 | FAIL (unificationRate=0) |
| easy | mid | high (97) | 10 | 0% | 100% | — | 30.4 | 6.89x | 29.3 | FAIL (unificationRate=0) |
| easy | weak | low (75) | 10 | 0% | 100% | — | 16.7 | 10.98x | 22.0 | PASS |
| easy | weak | mid (88) | 10 | 0% | 100% | — | 2.0 | 1.21x | 96.0 | FAIL (meanGrowthMultiple=1.205, unificationRate=0) |
| easy | weak | high (97) | 10 | 0% | 100% | — | 10.6 | 6.90x | 63.3 | FAIL (unificationRate=0) |
| normal | major | low (75) | 10 | 0% | 100% | — | 18.7 | 2.28x | 28.2 | FAIL (unificationRate=0) |
| normal | major | mid (88) | 10 | 0% | 100% | — | 8.1 | 0.90x | 39.4 | FAIL (unificationRate=0) |
| normal | major | high (97) | 10 | 0% | 100% | — | 21.4 | 2.44x | 26.2 | FAIL (unificationRate=0) |
| normal | mid | low (75) | 10 | 0% | 100% | — | 11.0 | 2.45x | 31.7 | FAIL (survivalRate=1) |
| normal | mid | mid (88) | 10 | 0% | 100% | — | 27.6 | 5.47x | 18.7 | FAIL (unificationRate=0) |
| normal | mid | high (97) | 10 | 0% | 100% | — | 25.1 | 4.96x | 27.2 | FAIL (unificationRate=0) |
| normal | weak | low (75) | 10 | 0% | 100% | — | 1.6 | 1.16x | 53.2 | FAIL (meanGrowthMultiple=1.161) |
| normal | weak | mid (88) | 10 | 0% | 100% | — | 1.6 | 1.09x | 40.1 | FAIL (survivalRate=1) |
| normal | weak | high (97) | 10 | 0% | 100% | — | 1.2 | 0.86x | 49.4 | FAIL (meanGrowthMultiple=0.864, unificationRate=0) |
| hard | major | low (75) | 10 | 0% | 100% | — | 3.1 | 0.36x | 55.7 | PASS |
| hard | major | mid (88) | 10 | 0% | 100% | — | 5.5 | 0.59x | 38.7 | FAIL (unificationRate=0) |
| hard | major | high (97) | 10 | 0% | 100% | — | 21.0 | 2.25x | 30.4 | FAIL (unificationRate=0) |
| hard | mid | low (75) | 10 | 0% | 100% | — | 10.5 | 2.42x | 49.0 | PASS |
| hard | mid | mid (88) | 10 | 0% | 100% | — | 19.0 | 3.58x | 21.9 | FAIL (unificationRate=0) |
| hard | mid | high (97) | 10 | 0% | 100% | — | 17.0 | 3.56x | 31.9 | FAIL (unificationRate=0) |
| hard | weak | low (75) | 10 | 0% | 100% | — | 1.2 | 0.81x | 50.2 | FAIL (survivalRate=1) |
| hard | weak | mid (88) | 10 | 0% | 100% | — | 2.1 | 1.47x | 41.0 | PASS |
| hard | weak | high (97) | 10 | 0% | 100% | — | 2.0 | 1.38x | 44.9 | FAIL (survivalRate=1) |

## 최대 horizon 최종 결과

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| easy | major | low | 10% | 100% | 33.3 | 4.42x |
| easy | major | mid | 90% | 100% | 39.8 | 4.58x |
| easy | major | high | 90% | 100% | 39.9 | 4.36x |
| easy | mid | low | 0% | 100% | 32.1 | 7.65x |
| easy | mid | mid | 70% | 100% | 36.8 | 8.03x |
| easy | mid | high | 20% | 100% | 30.9 | 7.13x |
| easy | weak | low | 0% | 100% | 29.3 | 21.95x |
| easy | weak | mid | 0% | 100% | 2.0 | 1.21x |
| easy | weak | high | 20% | 100% | 15.6 | 11.65x |
| normal | major | low | 0% | 100% | 19.4 | 2.48x |
| normal | major | mid | 20% | 50% | 8.6 | 1.02x |
| normal | major | high | 20% | 90% | 24.6 | 2.95x |
| normal | mid | low | 0% | 100% | 11.8 | 2.80x |
| normal | mid | mid | 20% | 100% | 32.1 | 7.03x |
| normal | mid | high | 40% | 100% | 37.6 | 8.62x |
| normal | weak | low | 0% | 30% | 0.9 | 0.65x |
| normal | weak | mid | 0% | 30% | 0.8 | 0.66x |
| normal | weak | high | 0% | 20% | 0.4 | 0.29x |
| hard | major | low | 0% | 40% | 2.4 | 0.31x |
| hard | major | mid | 0% | 30% | 6.9 | 0.87x |
| hard | major | high | 10% | 100% | 24.8 | 3.29x |
| hard | mid | low | 0% | 90% | 11.2 | 2.59x |
| hard | mid | mid | 20% | 90% | 25.8 | 5.67x |
| hard | mid | high | 10% | 100% | 22.9 | 5.09x |
| hard | weak | low | 0% | 20% | 0.3 | 0.23x |
| hard | weak | mid | 0% | 30% | 2.4 | 1.62x |
| hard | weak | high | 0% | 20% | 1.6 | 1.12x |
