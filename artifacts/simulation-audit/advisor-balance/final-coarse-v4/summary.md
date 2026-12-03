# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 541.9s
- 목표 밴드 적합: **10/15**, 총 이탈 오차(Loss): `0.2225`, 최종 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - 2 hard monotonicity violations
  - hard:major:mid unification 10% < 20%
- 필수 단조성(하드): **FAIL** (위반 2건)
  - [intellect] normal:mid: mid↔high reversed by 20%p
  - [intellect] normal:weak: low(20.2) > high(8.4)
- 미세 역전(소프트): **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 5건

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 0% | 80% | — | 12.8 | 1.52x | FAIL (unificationRate=0) |
| normal | major | mid (88) | 60% | 90% | 63.2m | 28.3 | 2.53x | PASS |
| normal | major | high (97) | 70% | 80% | 52.0m | 31.6 | 2.90x | FAIL (unificationRate=0.7) |
| normal | mid | low (75) | 0% | 40% | — | 8.1 | 1.85x | PASS |
| normal | mid | mid (88) | 60% | 90% | 72.0m | 27.7 | 4.86x | PASS |
| normal | mid | high (97) | 40% | 90% | 79.5m | 26.7 | 5.14x | FAIL (unificationRate=0.4) |
| normal | weak | low (75) | 0% | 50% | — | 2.4 | 1.53x | PASS |
| normal | weak | mid (88) | 0% | 40% | — | 1.7 | 1.01x | PASS |
| normal | weak | high (97) | 0% | 20% | — | 1.0 | 0.69x | FAIL (survivalRate=0.2, unificationRate=0) |
| easy | major | mid (88) | 90% | 100% | 34.4m | 39.7 | 3.45x | PASS |
| easy | mid | mid (88) | 90% | 100% | 41.1m | 36.1 | 5.46x | PASS |
| easy | weak | mid (88) | 60% | 100% | 75.7m | 35.2 | 22.37x | PASS |
| hard | major | mid (88) | 10% | 50% | 78.0m | 7.9 | 0.80x | FAIL (unificationRate=0.1) |
| hard | mid | mid (88) | 20% | 100% | 85.0m | 27.6 | 5.21x | PASS |
| hard | weak | mid (88) | 0% | 50% | — | 3.0 | 1.89x | PASS |
