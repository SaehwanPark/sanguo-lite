# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 51.8s
- 목표 밴드 적합: **1/15**, 총 이탈 오차(Loss): `2.746`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (3건)
  - [intellect] normal:major: low(23.3) > mid(19.0)
  - [intellect] normal:mid: mid(27.4) > high(26.7)
  - [difficulty] weak:mid: hard(34.4) > normal(26.5)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 0% | 83% | — | 3.5 | 0.49x | FAIL (unificationRate=0) |
| normal | major | mid (88) | 0% | 67% | — | 4.0 | 0.46x | FAIL (unificationRate=0) |
| normal | major | high (97) | 0% | 83% | — | 4.2 | 0.39x | FAIL (unificationRate=0) |
| normal | mid | low (75) | 0% | 83% | — | 4.7 | 1.23x | FAIL (survivalRate=0.833) |
| normal | mid | mid (88) | 0% | 83% | — | 5.5 | 1.32x | FAIL (unificationRate=0) |
| normal | mid | high (97) | 0% | 83% | — | 5.3 | 1.18x | FAIL (survivalRate=0.833, unificationRate=0) |
| normal | weak | low (75) | 0% | 67% | — | 2.2 | 1.31x | FAIL (survivalRate=0.667) |
| normal | weak | mid (88) | 0% | 83% | — | 2.0 | 1.13x | FAIL (survivalRate=0.833) |
| normal | weak | high (97) | 0% | 100% | — | 3.7 | 1.66x | FAIL (unificationRate=0) |
| easy | major | mid (88) | 0% | 100% | — | 24.0 | 1.97x | FAIL (unificationRate=0) |
| easy | mid | mid (88) | 0% | 100% | — | 5.7 | 1.42x | FAIL (unificationRate=0) |
| easy | weak | mid (88) | 0% | 100% | — | 2.0 | 1.48x | FAIL (unificationRate=0) |
| hard | major | mid (88) | 0% | 50% | — | 2.5 | 0.25x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 0% | 83% | — | 3.5 | 1.03x | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 0% | 100% | — | 4.7 | 1.88x | PASS |
