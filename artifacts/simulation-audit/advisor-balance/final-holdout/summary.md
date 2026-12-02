# 책사 지력·난이도 밸런스 감사 리포트 (holdout)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 6100..6109 (10판/셀, 총 270판), 소요 351.1s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `0.6675`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (10건)
  - [intellect] easy:major: low(143.6) > mid(101.9)
  - [intellect] easy:major: mid(101.9) > high(97.9)
  - [intellect] easy:weak: low(65.5) > mid(53.1)
  - [intellect] easy:weak: mid(53.1) > high(39.2)
  - [intellect] normal:major: low(93.7) > mid(78.9)
  - [intellect] hard:mid: mid(94.6) > high(54.3)
  - [intellect] hard:weak: mid(9.8) > high(9.4)
  - [difficulty] major:high: normal(123.4) > easy(97.9)
  - [difficulty] mid:low: hard(90.3) > normal(71.9)
  - [difficulty] mid:low: normal(71.9) > easy(47.7)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| easy | major | low (75) | 100% | 100% | 35.9m | 40.0 | 3.72x | — |
| easy | major | mid (88) | 70% | 80% | 54.4m | 28.5 | 2.38x | FAIL (unificationRate=0.7) |
| easy | major | high (97) | 60% | 90% | 53.7m | 31.9 | 3.09x | — |
| easy | mid | low (75) | 30% | 30% | 47.7m | 12.0 | 2.03x | — |
| easy | mid | mid (88) | 90% | 90% | 48.3m | 36.0 | 5.79x | PASS |
| easy | mid | high (97) | 100% | 100% | 49.3m | 40.0 | 6.25x | — |
| easy | weak | low (75) | 20% | 70% | 83.0m | 9.7 | 5.60x | — |
| easy | weak | mid (88) | 20% | 30% | 88.0m | 8.1 | 5.11x | FAIL (survivalRate=0.3) |
| easy | weak | high (97) | 0% | 40% | — | 9.7 | 5.84x | — |
| normal | major | low (75) | 60% | 80% | 55.0m | 27.5 | 2.75x | FAIL (unificationRate=0.6) |
| normal | major | mid (88) | 50% | 70% | 71.0m | 24.4 | 2.28x | FAIL (unificationRate=0.5) |
| normal | major | high (97) | 80% | 100% | 65.4m | 36.0 | 3.68x | FAIL (unificationRate=0.8) |
| normal | mid | low (75) | 30% | 80% | 74.7m | 23.3 | 4.39x | FAIL (survivalRate=0.8, unificationRate=0.3) |
| normal | mid | mid (88) | 60% | 100% | 71.7m | 30.7 | 5.57x | FAIL (unificationRate=0.6) |
| normal | mid | high (97) | 60% | 100% | 68.3m | 34.3 | 6.29x | PASS |
| normal | weak | low (75) | 0% | 40% | — | 4.4 | 2.53x | PASS |
| normal | weak | mid (88) | 0% | 70% | — | 2.1 | 1.41x | FAIL (survivalRate=0.7) |
| normal | weak | high (97) | 0% | 60% | — | 3.5 | 2.22x | FAIL (survivalRate=0.6, unificationRate=0) |
| hard | major | low (75) | 0% | 10% | — | 1.3 | 0.15x | — |
| hard | major | mid (88) | 0% | 40% | — | 6.3 | 0.68x | FAIL (unificationRate=0) |
| hard | major | high (97) | 30% | 90% | 83.0m | 18.7 | 1.96x | — |
| hard | mid | low (75) | 40% | 90% | 78.5m | 28.3 | 5.55x | — |
| hard | mid | mid (88) | 50% | 90% | 85.6m | 24.6 | 4.42x | FAIL (unificationRate=0.5) |
| hard | mid | high (97) | 10% | 90% | 90.0m | 21.6 | 4.35x | — |
| hard | weak | low (75) | 0% | 10% | — | 0.4 | 0.22x | — |
| hard | weak | mid (88) | 0% | 30% | — | 0.6 | 0.46x | PASS |
| hard | weak | high (97) | 0% | 30% | — | 0.6 | 0.39x | — |
