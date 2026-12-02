# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 161.8s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `1.2668`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (3건)
  - [intellect] normal:major: low(140.7) > mid(75.9)
  - [difficulty] major:mid: normal(75.9) > easy(70.8)
  - [difficulty] weak:mid: hard(11.4) > normal(10.8)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 100% | 100% | 48.0m | 40.0 | 3.14x | FAIL (unificationRate=1) |
| normal | major | mid (88) | 50% | 67% | 71.3m | 23.5 | 1.84x | FAIL (unificationRate=0.5) |
| normal | major | high (97) | 50% | 83% | 56.0m | 29.5 | 2.63x | FAIL (unificationRate=0.5) |
| normal | mid | low (75) | 50% | 100% | 78.0m | 31.0 | 5.24x | FAIL (survivalRate=1, unificationRate=0.5) |
| normal | mid | mid (88) | 67% | 100% | 69.0m | 34.0 | 5.38x | FAIL (unificationRate=0.667) |
| normal | mid | high (97) | 67% | 100% | 65.0m | 36.5 | 6.28x | FAIL (unificationRate=0.667) |
| normal | weak | low (75) | 0% | 33% | — | 0.3 | 0.19x | PASS |
| normal | weak | mid (88) | 0% | 33% | — | 0.8 | 0.49x | PASS |
| normal | weak | high (97) | 0% | 50% | — | 0.8 | 0.62x | FAIL (survivalRate=0.5, unificationRate=0) |
| easy | major | mid (88) | 50% | 50% | 53.7m | 20.0 | 1.65x | FAIL (unificationRate=0.5) |
| easy | mid | mid (88) | 83% | 100% | 59.6m | 34.3 | 5.01x | PASS |
| easy | weak | mid (88) | 0% | 50% | — | 1.7 | 0.75x | FAIL (survivalRate=0.5, unificationRate=0) |
| hard | major | mid (88) | 0% | 0% | — | 0.0 | 0.00x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 33% | 67% | 89.5m | 17.3 | 2.83x | FAIL (unificationRate=0.333) |
| hard | weak | mid (88) | 0% | 33% | — | 0.8 | 0.61x | PASS |
