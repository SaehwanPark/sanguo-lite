# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 165.9s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `1.8226`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (3건)
  - [intellect] normal:major: low(140.7) > mid(15.9)
  - [intellect] normal:weak: low(14.0) > mid(10.8)
  - [difficulty] weak:mid: hard(21.2) > normal(10.8)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 100% | 100% | 45.7m | 40.0 | 3.13x | FAIL (unificationRate=1) |
| normal | major | mid (88) | 0% | 50% | — | 8.0 | 0.67x | FAIL (unificationRate=0) |
| normal | major | high (97) | 33% | 83% | 66.5m | 21.3 | 1.77x | FAIL (unificationRate=0.333) |
| normal | mid | low (75) | 67% | 67% | 60.8m | 26.7 | 4.26x | FAIL (survivalRate=0.667, unificationRate=0.667) |
| normal | mid | mid (88) | 83% | 83% | 58.0m | 33.3 | 5.21x | FAIL (unificationRate=0.833) |
| normal | mid | high (97) | 83% | 100% | 66.8m | 38.5 | 6.16x | FAIL (unificationRate=0.833) |
| normal | weak | low (75) | 0% | 50% | — | 0.5 | 0.31x | FAIL (survivalRate=0.5) |
| normal | weak | mid (88) | 0% | 33% | — | 0.8 | 0.49x | PASS |
| normal | weak | high (97) | 0% | 50% | — | 3.7 | 2.07x | FAIL (survivalRate=0.5, unificationRate=0) |
| easy | major | mid (88) | 100% | 100% | 48.5m | 40.0 | 3.12x | PASS |
| easy | mid | mid (88) | 83% | 100% | 63.4m | 34.7 | 5.26x | PASS |
| easy | weak | mid (88) | 0% | 50% | — | 7.3 | 5.03x | FAIL (survivalRate=0.5, unificationRate=0) |
| hard | major | mid (88) | 0% | 0% | — | 0.0 | 0.00x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 0% | 67% | — | 12.2 | 2.21x | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 0% | 67% | — | 1.3 | 0.90x | PASS |
