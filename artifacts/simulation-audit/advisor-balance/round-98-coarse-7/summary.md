# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 218.6s
- 목표 밴드 적합: **5/15**, 총 이탈 오차(Loss): `0.6325`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (3건)
  - [intellect] normal:mid: mid(117.4) > high(91.4)
  - [intellect] normal:weak: low(16.1) > mid(15.2)
  - [difficulty] weak:mid: hard(17.6) > normal(15.2)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 40% | 90% | 59.5m | 23.5 | 2.45x | PASS |
| normal | major | mid (88) | 40% | 100% | 81.8m | 23.3 | 2.23x | FAIL (unificationRate=0.4) |
| normal | major | high (97) | 80% | 100% | 62.0m | 35.5 | 3.37x | FAIL (unificationRate=0.8) |
| normal | mid | low (75) | 40% | 90% | 81.5m | 28.7 | 5.27x | FAIL (survivalRate=0.9, unificationRate=0.4) |
| normal | mid | mid (88) | 60% | 90% | 72.8m | 35.2 | 6.97x | FAIL (unificationRate=0.6) |
| normal | mid | high (97) | 40% | 100% | 78.3m | 27.2 | 5.29x | FAIL (unificationRate=0.4) |
| normal | weak | low (75) | 0% | 50% | — | 1.1 | 0.71x | FAIL (survivalRate=0.5) |
| normal | weak | mid (88) | 0% | 40% | — | 1.6 | 1.04x | PASS |
| normal | weak | high (97) | 0% | 70% | — | 2.8 | 1.82x | FAIL (unificationRate=0) |
| easy | major | mid (88) | 60% | 60% | 56.5m | 24.0 | 2.19x | FAIL (unificationRate=0.6) |
| easy | mid | mid (88) | 90% | 90% | 49.7m | 36.0 | 5.61x | PASS |
| easy | weak | mid (88) | 0% | 30% | — | 3.3 | 1.93x | FAIL (survivalRate=0.3, unificationRate=0) |
| hard | major | mid (88) | 10% | 70% | 93.0m | 17.9 | 1.93x | FAIL (unificationRate=0.1) |
| hard | mid | mid (88) | 10% | 90% | 78.0m | 20.9 | 3.80x | PASS |
| hard | weak | mid (88) | 0% | 50% | — | 1.4 | 1.01x | PASS |
