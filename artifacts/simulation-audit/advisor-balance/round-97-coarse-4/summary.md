# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 153.1s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `1.1669`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (4건)
  - [intellect] normal:major: low(29.1) > mid(14.3)
  - [intellect] normal:mid: low(65.0) > mid(48.3)
  - [intellect] normal:weak: low(17.2) > mid(0.0)
  - [difficulty] mid:mid: hard(62.6) > normal(48.3)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 17% | 33% | 65.0m | 10.2 | 0.82x | FAIL (unificationRate=0.167) |
| normal | major | mid (88) | 0% | 50% | — | 3.8 | 0.36x | FAIL (unificationRate=0) |
| normal | major | high (97) | 33% | 100% | 56.0m | 17.8 | 1.48x | FAIL (unificationRate=0.333) |
| normal | mid | low (75) | 33% | 67% | 78.0m | 18.8 | 3.00x | FAIL (survivalRate=0.667, unificationRate=0.333) |
| normal | mid | mid (88) | 17% | 83% | 92.0m | 13.5 | 2.15x | FAIL (unificationRate=0.167) |
| normal | mid | high (97) | 67% | 100% | 75.5m | 33.2 | 4.96x | FAIL (unificationRate=0.667) |
| normal | weak | low (75) | 0% | 33% | — | 3.2 | 1.78x | PASS |
| normal | weak | mid (88) | 0% | 0% | — | 0.0 | 0.00x | FAIL (survivalRate=0) |
| normal | weak | high (97) | 0% | 33% | — | 1.0 | 0.55x | FAIL (survivalRate=0.333, unificationRate=0) |
| easy | major | mid (88) | 100% | 100% | 48.5m | 40.0 | 3.12x | PASS |
| easy | mid | mid (88) | 83% | 100% | 63.4m | 34.7 | 5.26x | PASS |
| easy | weak | mid (88) | 0% | 50% | — | 7.3 | 5.03x | FAIL (survivalRate=0.5, unificationRate=0) |
| hard | major | mid (88) | 0% | 17% | — | 0.2 | 0.03x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 17% | 83% | 90.0m | 29.7 | 5.02x | FAIL (unificationRate=0.167) |
| hard | weak | mid (88) | 0% | 0% | — | 0.0 | 0.00x | PASS |
