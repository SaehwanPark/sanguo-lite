# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 159.9s
- 목표 밴드 적합: **6/15**, 총 이탈 오차(Loss): `0.9711`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (1건)
  - [intellect] normal:mid: mid(141.7) > high(64.6)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 33% | 67% | 54.5m | 20.0 | 2.05x | PASS |
| normal | major | mid (88) | 67% | 83% | 53.3m | 33.0 | 3.51x | PASS |
| normal | major | high (97) | 100% | 100% | 37.7m | 40.0 | 3.29x | FAIL (unificationRate=1) |
| normal | mid | low (75) | 67% | 83% | 78.3m | 27.3 | 4.89x | FAIL (survivalRate=0.833, unificationRate=0.667) |
| normal | mid | mid (88) | 83% | 100% | 64.8m | 35.2 | 6.67x | FAIL (unificationRate=0.833) |
| normal | mid | high (97) | 33% | 67% | 61.0m | 17.3 | 2.92x | FAIL (survivalRate=0.667, unificationRate=0.333) |
| normal | weak | low (75) | 0% | 17% | — | 0.2 | 0.08x | PASS |
| normal | weak | mid (88) | 0% | 17% | — | 1.2 | 0.84x | FAIL (survivalRate=0.167) |
| normal | weak | high (97) | 0% | 50% | — | 4.0 | 2.01x | FAIL (survivalRate=0.5, unificationRate=0) |
| easy | major | mid (88) | 100% | 100% | 27.7m | 40.0 | 3.21x | PASS |
| easy | mid | mid (88) | 100% | 100% | 43.3m | 40.0 | 6.47x | PASS |
| easy | weak | mid (88) | 17% | 67% | 95.0m | 9.8 | 6.31x | FAIL (unificationRate=0.167) |
| hard | major | mid (88) | 0% | 0% | — | 0.0 | 0.00x | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 33% | 100% | 88.0m | 25.2 | 5.38x | FAIL (unificationRate=0.333) |
| hard | weak | mid (88) | 0% | 0% | — | 0.0 | 0.00x | PASS |
