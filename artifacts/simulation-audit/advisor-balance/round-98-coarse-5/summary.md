# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 202.0s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `0.885`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (3건)
  - [intellect] normal:mid: mid(125.4) > high(72.4)
  - [difficulty] weak:mid: hard(20.2) > normal(18.8)
  - [difficulty] weak:mid: normal(18.8) > easy(17.5)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 40% | 80% | 65.8m | 22.0 | 2.38x | PASS |
| normal | major | mid (88) | 40% | 100% | 71.8m | 25.3 | 2.36x | FAIL (unificationRate=0.4) |
| normal | major | high (97) | 60% | 80% | 55.7m | 31.4 | 3.10x | FAIL (unificationRate=0.6) |
| normal | mid | low (75) | 50% | 80% | 84.2m | 28.3 | 5.43x | FAIL (survivalRate=0.8, unificationRate=0.5) |
| normal | mid | mid (88) | 70% | 90% | 70.9m | 35.5 | 6.58x | FAIL (unificationRate=0.7) |
| normal | mid | high (97) | 30% | 90% | 74.0m | 22.7 | 3.98x | FAIL (unificationRate=0.3) |
| normal | weak | low (75) | 0% | 50% | — | 1.0 | 0.67x | FAIL (survivalRate=0.5) |
| normal | weak | mid (88) | 0% | 50% | — | 1.9 | 1.26x | PASS |
| normal | weak | high (97) | 0% | 90% | — | 4.6 | 2.94x | FAIL (unificationRate=0) |
| easy | major | mid (88) | 60% | 60% | 56.5m | 24.0 | 2.19x | FAIL (unificationRate=0.6) |
| easy | mid | mid (88) | 90% | 100% | 49.7m | 38.6 | 5.95x | PASS |
| easy | weak | mid (88) | 0% | 20% | — | 4.8 | 2.50x | FAIL (survivalRate=0.2, unificationRate=0) |
| hard | major | mid (88) | 10% | 50% | 76.0m | 7.7 | 0.82x | FAIL (unificationRate=0.1) |
| hard | mid | mid (88) | 20% | 100% | 79.5m | 15.1 | 2.75x | FAIL (unificationRate=0.2) |
| hard | weak | mid (88) | 0% | 50% | — | 2.3 | 1.53x | PASS |
