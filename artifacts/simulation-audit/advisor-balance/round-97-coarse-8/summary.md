# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 148.5s
- 목표 밴드 적합: **6/15**, 총 이탈 오차(Loss): `0.9652`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (4건)
  - [intellect] normal:mid: low(89.8) > mid(60.8)
  - [intellect] normal:weak: mid(19.5) > high(5.0)
  - [difficulty] mid:mid: hard(90.3) > normal(60.8)
  - [difficulty] weak:mid: hard(23.6) > normal(19.5)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 50% | 50% | 53.0m | 20.0 | 1.82x | FAIL (unificationRate=0.5) |
| normal | major | mid (88) | 83% | 83% | 33.2m | 33.3 | 2.66x | FAIL (unificationRate=0.833) |
| normal | major | high (97) | 100% | 100% | 36.5m | 40.0 | 3.15x | FAIL (unificationRate=1) |
| normal | mid | low (75) | 50% | 83% | 65.3m | 21.7 | 3.80x | FAIL (survivalRate=0.833, unificationRate=0.5) |
| normal | mid | mid (88) | 33% | 67% | 42.0m | 14.3 | 2.16x | FAIL (survivalRate=0.667) |
| normal | mid | high (97) | 50% | 100% | 51.3m | 21.3 | 3.21x | PASS |
| normal | weak | low (75) | 0% | 17% | — | 0.2 | 0.08x | PASS |
| normal | weak | mid (88) | 0% | 33% | — | 3.3 | 2.24x | PASS |
| normal | weak | high (97) | 0% | 17% | — | 0.3 | 0.17x | FAIL (survivalRate=0.167, unificationRate=0) |
| easy | major | mid (88) | 100% | 100% | 23.3m | 40.0 | 3.06x | PASS |
| easy | mid | mid (88) | 83% | 100% | 51.6m | 35.0 | 6.29x | PASS |
| easy | weak | mid (88) | 0% | 33% | — | 6.8 | 4.83x | FAIL (survivalRate=0.333, unificationRate=0) |
| hard | major | mid (88) | 0% | 33% | — | 1.2 | 0.11x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 50% | 83% | 74.3m | 20.7 | 3.90x | FAIL (unificationRate=0.5) |
| hard | weak | mid (88) | 0% | 50% | — | 3.8 | 2.21x | PASS |
