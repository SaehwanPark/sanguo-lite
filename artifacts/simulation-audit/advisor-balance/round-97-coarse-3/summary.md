# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 105.6s
- 목표 밴드 적합: **4/15**, 총 이탈 오차(Loss): `1.8887`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (6건)
  - [intellect] normal:major: low(4.3) > mid(0.0)
  - [intellect] normal:mid: low(58.6) > mid(53.7)
  - [intellect] normal:weak: low(43.8) > mid(38.3)
  - [intellect] normal:weak: mid(38.3) > high(9.8)
  - [difficulty] major:mid: hard(4.2) > normal(0.0)
  - [difficulty] weak:mid: normal(38.3) > easy(9.5)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 0% | 17% | — | 0.2 | 0.02x | FAIL (unificationRate=0) |
| normal | major | mid (88) | 0% | 0% | — | 0.0 | 0.00x | FAIL (unificationRate=0) |
| normal | major | high (97) | 17% | 67% | 66.0m | 11.8 | 1.06x | FAIL (unificationRate=0.167) |
| normal | mid | low (75) | 33% | 50% | 80.0m | 15.8 | 2.56x | FAIL (unificationRate=0.333) |
| normal | mid | mid (88) | 17% | 83% | 67.0m | 19.5 | 3.24x | FAIL (unificationRate=0.167) |
| normal | mid | high (97) | 33% | 67% | 62.5m | 23.8 | 3.54x | FAIL (survivalRate=0.667, unificationRate=0.333) |
| normal | weak | low (75) | 17% | 33% | 88.0m | 6.8 | 3.75x | PASS |
| normal | weak | mid (88) | 0% | 100% | — | 4.7 | 2.65x | FAIL (survivalRate=1) |
| normal | weak | high (97) | 0% | 17% | — | 1.5 | 1.13x | FAIL (survivalRate=0.167, unificationRate=0) |
| easy | major | mid (88) | 83% | 83% | 39.2m | 33.3 | 2.61x | PASS |
| easy | mid | mid (88) | 83% | 100% | 55.2m | 39.3 | 5.35x | PASS |
| easy | weak | mid (88) | 0% | 33% | — | 0.3 | 0.23x | FAIL (survivalRate=0.333, unificationRate=0) |
| hard | major | mid (88) | 0% | 17% | — | 0.2 | 0.01x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 0% | 83% | — | 21.5 | 3.16x | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 0% | 17% | — | 0.2 | 0.12x | PASS |
