# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 106.8s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `1.7274`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (1건)
  - [difficulty] mid:mid: hard(62.6) > normal(40.7)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 0% | 0% | — | 0.0 | 0.00x | FAIL (unificationRate=0) |
| normal | major | mid (88) | 0% | 17% | — | 0.7 | 0.05x | FAIL (unificationRate=0) |
| normal | major | high (97) | 0% | 17% | — | 4.3 | 0.39x | FAIL (unificationRate=0) |
| normal | mid | low (75) | 17% | 17% | 78.0m | 6.7 | 1.04x | FAIL (survivalRate=0.167, unificationRate=0.167) |
| normal | mid | mid (88) | 17% | 67% | 73.0m | 9.5 | 1.46x | FAIL (survivalRate=0.667, unificationRate=0.167) |
| normal | mid | high (97) | 17% | 83% | 74.0m | 22.7 | 3.71x | FAIL (survivalRate=0.833, unificationRate=0.167) |
| normal | weak | low (75) | 0% | 0% | — | 0.0 | 0.00x | PASS |
| normal | weak | mid (88) | 0% | 17% | — | 0.7 | 0.28x | FAIL (survivalRate=0.167) |
| normal | weak | high (97) | 0% | 33% | — | 3.0 | 1.42x | FAIL (survivalRate=0.333, unificationRate=0) |
| easy | major | mid (88) | 100% | 100% | 48.5m | 40.0 | 3.12x | PASS |
| easy | mid | mid (88) | 83% | 100% | 63.4m | 34.7 | 5.26x | PASS |
| easy | weak | mid (88) | 0% | 50% | — | 7.3 | 5.03x | FAIL (survivalRate=0.5, unificationRate=0) |
| hard | major | mid (88) | 0% | 17% | — | 0.2 | 0.03x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 17% | 83% | 90.0m | 29.7 | 5.02x | FAIL (unificationRate=0.167) |
| hard | weak | mid (88) | 0% | 0% | — | 0.0 | 0.00x | PASS |
