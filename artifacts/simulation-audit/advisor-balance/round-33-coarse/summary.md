# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 125.0s
- 목표 밴드 적합: **2/15**, 총 이탈 오차(Loss): `2.1908`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (2건)
  - [intellect] normal:weak: mid(33.5) > high(33.0)
  - [difficulty] weak:mid: hard(34.0) > normal(33.5)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 0% | 67% | — | 4.5 | 0.52x | FAIL (unificationRate=0) |
| normal | major | mid (88) | 0% | 100% | — | 10.5 | 1.23x | FAIL (unificationRate=0) |
| normal | major | high (97) | 0% | 100% | — | 13.2 | 1.66x | FAIL (unificationRate=0) |
| normal | mid | low (75) | 0% | 33% | — | 0.8 | 0.25x | FAIL (survivalRate=0.333) |
| normal | mid | mid (88) | 0% | 100% | — | 4.5 | 1.63x | FAIL (unificationRate=0) |
| normal | mid | high (97) | 0% | 100% | — | 4.3 | 1.66x | FAIL (unificationRate=0) |
| normal | weak | low (75) | 0% | 67% | — | 1.5 | 1.00x | FAIL (survivalRate=0.667) |
| normal | weak | mid (88) | 0% | 100% | — | 2.7 | 1.70x | FAIL (survivalRate=1) |
| normal | weak | high (97) | 0% | 100% | — | 2.5 | 1.60x | FAIL (unificationRate=0) |
| easy | major | mid (88) | 100% | 100% | 55.7m | 40.0 | 3.99x | PASS |
| easy | mid | mid (88) | 0% | 100% | — | 10.5 | 2.48x | FAIL (unificationRate=0) |
| easy | weak | mid (88) | 0% | 100% | — | 17.2 | 10.70x | FAIL (unificationRate=0) |
| hard | major | mid (88) | 0% | 100% | — | 8.7 | 1.08x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 0% | 100% | — | 4.0 | 1.53x | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 0% | 100% | — | 2.5 | 1.79x | PASS |
