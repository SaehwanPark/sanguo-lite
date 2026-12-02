# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 234.4s
- 목표 밴드 적합: **3/15**, 총 이탈 오차(Loss): `1.175`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (6건)
  - [intellect] normal:major: low(93.8) > mid(91.8)
  - [intellect] normal:mid: low(137.8) > mid(97.1)
  - [intellect] normal:mid: mid(97.1) > high(74.3)
  - [intellect] normal:weak: low(30.7) > mid(27.9)
  - [intellect] normal:weak: mid(27.9) > high(11.4)
  - [difficulty] major:mid: normal(91.8) > easy(90.4)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 60% | 80% | 60.0m | 27.8 | 2.76x | FAIL (unificationRate=0.6) |
| normal | major | mid (88) | 50% | 100% | 63.6m | 34.0 | 3.37x | FAIL (unificationRate=0.5) |
| normal | major | high (97) | 90% | 100% | 61.6m | 39.8 | 3.91x | PASS |
| normal | mid | low (75) | 80% | 100% | 80.9m | 35.2 | 6.55x | FAIL (survivalRate=1, unificationRate=0.8) |
| normal | mid | mid (88) | 50% | 90% | 76.4m | 28.0 | 4.91x | FAIL (unificationRate=0.5) |
| normal | mid | high (97) | 30% | 100% | 76.0m | 21.4 | 3.86x | FAIL (unificationRate=0.3) |
| normal | weak | low (75) | 0% | 70% | — | 4.4 | 2.63x | FAIL (survivalRate=0.7) |
| normal | weak | mid (88) | 0% | 70% | — | 3.5 | 2.08x | FAIL (survivalRate=0.7) |
| normal | weak | high (97) | 0% | 30% | — | 1.2 | 0.78x | FAIL (survivalRate=0.3, unificationRate=0) |
| easy | major | mid (88) | 60% | 70% | 49.2m | 27.2 | 2.57x | FAIL (unificationRate=0.6) |
| easy | mid | mid (88) | 70% | 100% | 53.1m | 33.6 | 5.78x | PASS |
| easy | weak | mid (88) | 10% | 50% | 73.0m | 6.9 | 3.50x | FAIL (survivalRate=0.5, unificationRate=0.1) |
| hard | major | mid (88) | 30% | 90% | 78.3m | 24.8 | 2.73x | FAIL (unificationRate=0.3) |
| hard | mid | mid (88) | 20% | 90% | 73.0m | 23.9 | 4.81x | FAIL (unificationRate=0.2) |
| hard | weak | mid (88) | 0% | 40% | — | 1.5 | 1.05x | PASS |
