# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 5100..5105 (6판/셀, 총 90판), 소요 136.2s
- 목표 밴드 적합: **5/15**, 총 이탈 오차(Loss): `1.1446`, 최종 판정: **FAIL**
- 단조성 제약: **FAIL** (3건)
  - [intellect] normal:major: mid(122.4) > high(121.9)
  - [intellect] normal:mid: mid(138.2) > high(39.0)
  - [intellect] normal:weak: mid(11.4) > high(4.6)

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 17% | 17% | 50.0m | 6.7 | 0.59x | FAIL (unificationRate=0.167) |
| normal | major | mid (88) | 83% | 100% | 37.4m | 33.8 | 2.82x | FAIL (unificationRate=0.833) |
| normal | major | high (97) | 83% | 100% | 35.0m | 33.7 | 2.73x | FAIL (unificationRate=0.833) |
| normal | mid | low (75) | 33% | 67% | 88.5m | 14.2 | 2.68x | FAIL (survivalRate=0.667, unificationRate=0.333) |
| normal | mid | mid (88) | 83% | 100% | 53.6m | 35.5 | 5.98x | FAIL (unificationRate=0.833) |
| normal | mid | high (97) | 17% | 50% | 89.0m | 10.5 | 1.96x | FAIL (survivalRate=0.5, unificationRate=0.167) |
| normal | weak | low (75) | 0% | 17% | — | 0.3 | 0.18x | PASS |
| normal | weak | mid (88) | 0% | 33% | — | 1.0 | 0.61x | PASS |
| normal | weak | high (97) | 0% | 17% | — | 0.2 | 0.09x | FAIL (survivalRate=0.167, unificationRate=0) |
| easy | major | mid (88) | 100% | 100% | 23.3m | 40.0 | 3.06x | PASS |
| easy | mid | mid (88) | 83% | 100% | 51.6m | 35.0 | 6.29x | PASS |
| easy | weak | mid (88) | 0% | 33% | — | 6.8 | 4.83x | FAIL (survivalRate=0.333, unificationRate=0) |
| hard | major | mid (88) | 83% | 83% | 44.0m | 33.3 | 2.63x | FAIL (unificationRate=0.833) |
| hard | mid | mid (88) | 17% | 83% | 47.0m | 14.3 | 2.19x | FAIL (unificationRate=0.167) |
| hard | weak | mid (88) | 0% | 0% | — | 0.0 | 0.00x | PASS |
