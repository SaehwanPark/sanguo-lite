# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 212.9s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `1.07`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (6건)
  - [intellect] normal:major: low(134.5) > mid(117.5)
  - [intellect] normal:major: mid(117.5) > high(112.2)
  - [intellect] normal:mid: mid(136.3) > high(63.8)
  - [intellect] normal:weak: mid(25.7) > high(23.2)
  - [difficulty] major:mid: normal(117.5) > easy(114.6)
  - [difficulty] weak:mid: hard(27.0) > normal(25.7)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 90% | 100% | 61.2m | 38.1 | 3.89x | FAIL (unificationRate=0.9) |
| normal | major | mid (88) | 80% | 90% | 59.9m | 33.2 | 3.00x | FAIL (unificationRate=0.8) |
| normal | major | high (97) | 70% | 100% | 65.3m | 33.8 | 3.44x | FAIL (unificationRate=0.7) |
| normal | mid | low (75) | 40% | 70% | 76.0m | 24.8 | 4.82x | FAIL (survivalRate=0.7, unificationRate=0.4) |
| normal | mid | mid (88) | 80% | 100% | 76.0m | 37.3 | 6.26x | FAIL (unificationRate=0.8) |
| normal | mid | high (97) | 20% | 90% | 74.0m | 20.4 | 4.26x | FAIL (unificationRate=0.2) |
| normal | weak | low (75) | 0% | 40% | — | 0.6 | 0.43x | PASS |
| normal | weak | mid (88) | 0% | 70% | — | 2.5 | 1.65x | FAIL (survivalRate=0.7) |
| normal | weak | high (97) | 0% | 60% | — | 2.3 | 1.63x | FAIL (survivalRate=0.6, unificationRate=0) |
| easy | major | mid (88) | 80% | 90% | 26.6m | 32.1 | 2.43x | PASS |
| easy | mid | mid (88) | 90% | 90% | 48.7m | 36.0 | 5.28x | PASS |
| easy | weak | mid (88) | 10% | 20% | 76.0m | 5.3 | 2.91x | FAIL (survivalRate=0.2, unificationRate=0.1) |
| hard | major | mid (88) | 30% | 70% | 69.0m | 20.5 | 2.03x | FAIL (unificationRate=0.3) |
| hard | mid | mid (88) | 50% | 90% | 85.2m | 23.3 | 4.47x | FAIL (unificationRate=0.5) |
| hard | weak | mid (88) | 0% | 70% | — | 2.7 | 1.90x | PASS |
