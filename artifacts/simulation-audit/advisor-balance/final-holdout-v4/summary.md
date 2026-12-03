# 책사 지력·난이도 밸런스 감사 리포트 (holdout)

- 시나리오: `scen_guandu_realm_200`, 96개월, 시드 6100..6109 (10판/셀, 총 270판), 소요 285.3s
- 목표 밴드 적합: **10/15**, 총 이탈 오차(Loss): `0.245`, 최종 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - 3 soft reversals > 2
- 필수 단조성(하드): **PASS** (위반 0건)
- 미세 역전(소프트): **초과** (3건, 최대 2건)
  - [intellect] easy:weak: mid↔high reversed by 10%p
  - [intellect] hard:major: mid↔high reversed by 10%p
  - [difficulty] major:mid: hard↔normal reversed by 10%p
- 대상 셀 밴드 미적합: 5건

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| easy | major | low (75) | 100% | 100% | 43.6m | 40.0 | 4.08x | — |
| easy | major | mid (88) | 100% | 100% | 33.7m | 40.0 | 3.17x | PASS |
| easy | major | high (97) | 100% | 100% | 27.7m | 40.0 | 3.15x | — |
| easy | mid | low (75) | 90% | 100% | 57.2m | 38.5 | 7.59x | — |
| easy | mid | mid (88) | 90% | 100% | 38.0m | 39.7 | 5.80x | PASS |
| easy | mid | high (97) | 100% | 100% | 37.6m | 40.0 | 5.92x | — |
| easy | weak | low (75) | 0% | 100% | — | 22.7 | 14.44x | — |
| easy | weak | mid (88) | 60% | 100% | 76.2m | 37.6 | 24.05x | PASS |
| easy | weak | high (97) | 50% | 100% | 75.2m | 38.6 | 25.55x | — |
| normal | major | low (75) | 0% | 100% | — | 16.6 | 2.00x | FAIL (unificationRate=0) |
| normal | major | mid (88) | 20% | 50% | 67.0m | 10.4 | 1.00x | FAIL (unificationRate=0.2) |
| normal | major | high (97) | 70% | 100% | 62.9m | 38.2 | 3.82x | FAIL (unificationRate=0.7) |
| normal | mid | low (75) | 0% | 70% | — | 10.4 | 2.21x | PASS |
| normal | mid | mid (88) | 40% | 80% | 78.8m | 20.7 | 3.58x | PASS |
| normal | mid | high (97) | 40% | 100% | 81.8m | 30.1 | 6.04x | FAIL (unificationRate=0.4) |
| normal | weak | low (75) | 0% | 40% | — | 1.2 | 0.71x | PASS |
| normal | weak | mid (88) | 0% | 40% | — | 0.8 | 0.47x | PASS |
| normal | weak | high (97) | 0% | 80% | — | 1.8 | 1.30x | FAIL (unificationRate=0) |
| hard | major | low (75) | 0% | 50% | — | 6.9 | 0.83x | — |
| hard | major | mid (88) | 30% | 50% | 75.3m | 13.9 | 1.40x | PASS |
| hard | major | high (97) | 20% | 80% | 61.0m | 21.2 | 2.34x | — |
| hard | mid | low (75) | 0% | 90% | — | 10.9 | 2.37x | — |
| hard | mid | mid (88) | 20% | 80% | 68.5m | 20.6 | 3.93x | PASS |
| hard | mid | high (97) | 20% | 90% | 79.0m | 24.4 | 4.88x | — |
| hard | weak | low (75) | 0% | 60% | — | 1.5 | 1.01x | — |
| hard | weak | mid (88) | 0% | 70% | — | 2.6 | 1.82x | PASS |
| hard | weak | high (97) | 0% | 50% | — | 2.9 | 1.88x | — |
