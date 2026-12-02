# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 182.6s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `0.7975`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (4건)
  - [intellect] normal:mid: low(46.4) > mid(33.1)
  - [intellect] normal:mid: mid(33.1) > high(22.7)
  - [intellect] normal:weak: low(16.1) > mid(15.2)
  - [difficulty] weak:mid: hard(17.6) > normal(15.2)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 40% | 90% | 59.5m | 23.5 | 2.45x | PASS |
| normal | major | mid (88) | 40% | 100% | 81.8m | 23.3 | 2.23x | FAIL (unificationRate=0.4) |
| normal | major | high (97) | 80% | 100% | 62.0m | 35.5 | 3.37x | FAIL (unificationRate=0.8) |
| normal | mid | low (75) | 10% | 60% | 91.0m | 14.1 | 4.28x | PASS |
| normal | mid | mid (88) | 10% | 50% | 83.0m | 7.4 | 2.13x | FAIL (survivalRate=0.5, unificationRate=0.1) |
| normal | mid | high (97) | 0% | 60% | — | 4.3 | 1.54x | FAIL (survivalRate=0.6, unificationRate=0) |
| normal | weak | low (75) | 0% | 50% | — | 1.1 | 0.71x | FAIL (survivalRate=0.5) |
| normal | weak | mid (88) | 0% | 40% | — | 1.6 | 1.04x | PASS |
| normal | weak | high (97) | 0% | 70% | — | 2.8 | 1.82x | FAIL (unificationRate=0) |
| easy | major | mid (88) | 60% | 60% | 56.5m | 24.0 | 2.19x | FAIL (unificationRate=0.6) |
| easy | mid | mid (88) | 40% | 60% | 70.8m | 16.6 | 4.33x | FAIL (unificationRate=0.4) |
| easy | weak | mid (88) | 0% | 30% | — | 3.3 | 1.93x | FAIL (survivalRate=0.3, unificationRate=0) |
| hard | major | mid (88) | 10% | 70% | 93.0m | 17.9 | 1.93x | FAIL (unificationRate=0.1) |
| hard | mid | mid (88) | 0% | 0% | — | 0.0 | 0.00x | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 0% | 50% | — | 1.4 | 1.01x | PASS |
