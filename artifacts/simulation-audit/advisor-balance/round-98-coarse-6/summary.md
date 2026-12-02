# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 198.6s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `0.745`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (3건)
  - [intellect] normal:mid: mid(117.4) > high(59.6)
  - [intellect] normal:weak: low(16.1) > mid(15.2)
  - [difficulty] weak:mid: hard(15.7) > normal(15.2)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 40% | 90% | 59.5m | 23.5 | 2.45x | PASS |
| normal | major | mid (88) | 40% | 100% | 81.8m | 23.3 | 2.23x | FAIL (unificationRate=0.4) |
| normal | major | high (97) | 70% | 80% | 56.9m | 31.9 | 2.94x | FAIL (unificationRate=0.7) |
| normal | mid | low (75) | 40% | 90% | 81.5m | 28.7 | 5.27x | FAIL (survivalRate=0.9, unificationRate=0.4) |
| normal | mid | mid (88) | 60% | 90% | 72.8m | 35.2 | 6.97x | FAIL (unificationRate=0.6) |
| normal | mid | high (97) | 20% | 90% | 73.0m | 19.4 | 3.41x | FAIL (unificationRate=0.2) |
| normal | weak | low (75) | 0% | 50% | — | 1.1 | 0.71x | FAIL (survivalRate=0.5) |
| normal | weak | mid (88) | 0% | 40% | — | 1.6 | 1.04x | PASS |
| normal | weak | high (97) | 0% | 60% | — | 2.8 | 1.74x | FAIL (survivalRate=0.6, unificationRate=0) |
| easy | major | mid (88) | 60% | 60% | 56.5m | 24.0 | 2.19x | FAIL (unificationRate=0.6) |
| easy | mid | mid (88) | 90% | 90% | 49.7m | 36.0 | 5.61x | PASS |
| easy | weak | mid (88) | 0% | 30% | — | 3.3 | 1.93x | FAIL (survivalRate=0.3, unificationRate=0) |
| hard | major | mid (88) | 10% | 50% | 76.0m | 7.4 | 0.79x | FAIL (unificationRate=0.1) |
| hard | mid | mid (88) | 20% | 100% | 84.5m | 18.8 | 3.72x | FAIL (unificationRate=0.2) |
| hard | weak | mid (88) | 0% | 50% | — | 0.8 | 0.64x | PASS |
