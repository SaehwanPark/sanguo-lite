# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 193.6s
- 목표 밴드 적합: **3/15**, 총 이탈 오차(Loss): `0.6375`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (5건)
  - [intellect] normal:major: low(107.9) > mid(80.0)
  - [intellect] normal:mid: low(90.7) > mid(75.2)
  - [intellect] normal:weak: low(30.1) > mid(12.9)
  - [difficulty] major:mid: normal(80.0) > easy(71.7)
  - [difficulty] weak:mid: hard(24.9) > normal(12.9)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 70% | 90% | 59.9m | 29.0 | 3.09x | FAIL (unificationRate=0.7) |
| normal | major | mid (88) | 50% | 80% | 54.0m | 21.7 | 2.00x | FAIL (unificationRate=0.5) |
| normal | major | high (97) | 70% | 90% | 54.9m | 29.1 | 2.65x | FAIL (unificationRate=0.7) |
| normal | mid | low (75) | 50% | 70% | 75.8m | 24.0 | 4.64x | FAIL (survivalRate=0.7, unificationRate=0.5) |
| normal | mid | mid (88) | 40% | 80% | 73.5m | 18.3 | 3.05x | FAIL (unificationRate=0.4) |
| normal | mid | high (97) | 40% | 90% | 77.3m | 29.6 | 6.18x | FAIL (unificationRate=0.4) |
| normal | weak | low (75) | 0% | 50% | — | 6.0 | 3.51x | FAIL (survivalRate=0.5) |
| normal | weak | mid (88) | 0% | 40% | — | 1.0 | 0.59x | PASS |
| normal | weak | high (97) | 0% | 70% | — | 1.4 | 0.95x | FAIL (unificationRate=0) |
| easy | major | mid (88) | 40% | 80% | 48.8m | 24.6 | 2.34x | FAIL (unificationRate=0.4) |
| easy | mid | mid (88) | 80% | 100% | 47.6m | 36.9 | 5.76x | PASS |
| easy | weak | mid (88) | 20% | 60% | 86.5m | 11.4 | 6.10x | FAIL (survivalRate=0.6) |
| hard | major | mid (88) | 0% | 20% | — | 4.3 | 0.58x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 20% | 70% | 89.0m | 19.0 | 3.50x | FAIL (unificationRate=0.2) |
| hard | weak | mid (88) | 0% | 60% | — | 3.3 | 1.99x | PASS |
