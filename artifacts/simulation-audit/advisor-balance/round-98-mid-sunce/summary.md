# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 182.2s
- 목표 밴드 적합: **2/15**, 총 이탈 오차(Loss): `1.41`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (4건)
  - [intellect] normal:major: low(118.7) > mid(47.0)
  - [intellect] normal:mid: low(71.9) > mid(24.2)
  - [intellect] normal:weak: low(23.9) > mid(23.4)
  - [intellect] normal:weak: mid(23.4) > high(15.1)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 80% | 90% | 66.9m | 32.5 | 3.24x | FAIL (unificationRate=0.8) |
| normal | major | mid (88) | 20% | 80% | 67.0m | 15.7 | 1.40x | FAIL (unificationRate=0.2) |
| normal | major | high (97) | 60% | 90% | 63.8m | 30.3 | 2.91x | FAIL (unificationRate=0.6) |
| normal | mid | low (75) | 20% | 80% | 83.5m | 21.5 | 6.38x | FAIL (survivalRate=0.8, unificationRate=0.2) |
| normal | mid | mid (88) | 10% | 30% | 93.0m | 4.3 | 1.34x | FAIL (survivalRate=0.3, unificationRate=0.1) |
| normal | mid | high (97) | 0% | 70% | — | 6.8 | 1.94x | FAIL (survivalRate=0.7, unificationRate=0) |
| normal | weak | low (75) | 0% | 60% | — | 2.7 | 1.79x | FAIL (survivalRate=0.6) |
| normal | weak | mid (88) | 0% | 70% | — | 1.7 | 1.17x | FAIL (survivalRate=0.7) |
| normal | weak | high (97) | 0% | 40% | — | 1.7 | 1.01x | FAIL (survivalRate=0.4, unificationRate=0) |
| easy | major | mid (88) | 90% | 90% | 49.1m | 36.0 | 3.10x | PASS |
| easy | mid | mid (88) | 30% | 70% | 69.3m | 21.3 | 6.09x | FAIL (unificationRate=0.3) |
| easy | weak | mid (88) | 10% | 30% | 88.0m | 5.1 | 3.24x | FAIL (survivalRate=0.3, unificationRate=0.1) |
| hard | major | mid (88) | 0% | 50% | — | 3.9 | 0.45x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 0% | 30% | — | 4.5 | 1.32x | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 0% | 60% | — | 2.0 | 1.35x | PASS |
