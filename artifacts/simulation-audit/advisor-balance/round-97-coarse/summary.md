# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 45.1s
- 목표 밴드 적합: **2/15**, 총 이탈 오차(Loss): `3.1888`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (3건)
  - [intellect] normal:major: low(29.2) > mid(18.1)
  - [intellect] normal:weak: mid(24.8) > high(5.3)
  - [difficulty] weak:mid: normal(24.8) > easy(16.2)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 17% | 33% | 35.0m | 9.7 | 0.83x | FAIL (unificationRate=0.167) |
| normal | major | mid (88) | 0% | 50% | — | 9.2 | 1.13x | FAIL (unificationRate=0) |
| normal | major | high (97) | 33% | 67% | 61.0m | 20.3 | 1.63x | FAIL (unificationRate=0.333) |
| normal | mid | low (75) | 0% | 0% | — | 0.0 | 0.00x | FAIL (survivalRate=0) |
| normal | mid | mid (88) | 0% | 0% | — | 0.0 | 0.00x | FAIL (survivalRate=0, unificationRate=0) |
| normal | mid | high (97) | 0% | 0% | — | 0.0 | 0.00x | FAIL (survivalRate=0, unificationRate=0) |
| normal | weak | low (75) | 0% | 17% | — | 0.3 | 0.16x | PASS |
| normal | weak | mid (88) | 0% | 67% | — | 2.7 | 1.63x | FAIL (survivalRate=0.667) |
| normal | weak | high (97) | 0% | 17% | — | 0.5 | 0.23x | FAIL (survivalRate=0.167, unificationRate=0) |
| easy | major | mid (88) | 50% | 50% | 58.7m | 20.0 | 1.66x | FAIL (unificationRate=0.5) |
| easy | mid | mid (88) | 17% | 17% | 62.0m | 6.7 | 1.44x | FAIL (unificationRate=0.167) |
| easy | weak | mid (88) | 0% | 50% | — | 1.7 | 0.75x | FAIL (survivalRate=0.5, unificationRate=0) |
| hard | major | mid (88) | 0% | 33% | — | 4.2 | 0.40x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 0% | 0% | — | 0.0 | 0.00x | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 0% | 0% | — | 0.0 | 0.00x | PASS |
