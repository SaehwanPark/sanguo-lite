# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 192.8s
- 목표 밴드 적합: **7/15**, 총 이탈 오차(Loss): `0.9825`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (5건)
  - [intellect] normal:major: mid(93.1) > high(91.3)
  - [intellect] normal:mid: low(115.7) > mid(106.9)
  - [intellect] normal:mid: mid(106.9) > high(69.9)
  - [difficulty] major:mid: normal(93.1) > easy(90.5)
  - [difficulty] weak:mid: hard(12.7) > normal(12.3)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 40% | 60% | 57.3m | 17.8 | 1.84x | PASS |
| normal | major | mid (88) | 60% | 80% | 69.5m | 27.7 | 2.63x | PASS |
| normal | major | high (97) | 60% | 70% | 62.5m | 27.3 | 2.77x | FAIL (unificationRate=0.6) |
| normal | mid | low (75) | 60% | 90% | 83.0m | 33.9 | 6.63x | FAIL (survivalRate=0.9, unificationRate=0.6) |
| normal | mid | mid (88) | 60% | 90% | 71.8m | 28.4 | 4.88x | FAIL (unificationRate=0.6) |
| normal | mid | high (97) | 20% | 100% | 76.0m | 23.8 | 4.99x | FAIL (unificationRate=0.2) |
| normal | weak | low (75) | 0% | 10% | — | 0.8 | 0.47x | PASS |
| normal | weak | mid (88) | 0% | 40% | — | 0.7 | 0.47x | PASS |
| normal | weak | high (97) | 0% | 50% | — | 5.1 | 3.11x | FAIL (survivalRate=0.5, unificationRate=0) |
| easy | major | mid (88) | 60% | 70% | 60.3m | 27.9 | 2.59x | FAIL (unificationRate=0.6) |
| easy | mid | mid (88) | 100% | 100% | 51.8m | 40.0 | 6.12x | PASS |
| easy | weak | mid (88) | 0% | 30% | — | 2.9 | 1.46x | FAIL (survivalRate=0.3, unificationRate=0) |
| hard | major | mid (88) | 0% | 60% | — | 6.2 | 0.60x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 10% | 90% | 80.0m | 18.2 | 3.51x | PASS |
| hard | weak | mid (88) | 0% | 40% | — | 0.9 | 0.54x | PASS |
