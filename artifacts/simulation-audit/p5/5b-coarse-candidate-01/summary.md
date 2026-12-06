# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 / 최대 168개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 218.9s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 e4ce0925e182f80403f0eec3ce7fa170830d5563
- 작업 diff SHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, 설정 SHA-256: 12315ecde4a34fbf86a7ee983c0635649092596c96ac60da28855264183d3172
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=coarse --turns=168 --comparison-horizon=96 --seed-start=5100 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-01-config.json --output=artifacts/simulation-audit/p5/5b-coarse-candidate-01
- 목표 밴드 적합: **2/15**, 총 이탈 오차(Loss): `4.4226`, 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - Loss 4.4226 > 0.45
  - hard:major:mid unification 0% < 20%
- 20%p 이상 역전(하드): **PASS** (0건)
- 10%p 국소 역전: **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 13건
- 구조 실패: 0건

| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 10 | 0% | 100% | — | 1.9 | 0.19x | 38.6 | FAIL (unificationRate=0) |
| normal | major | mid (88) | 10 | 0% | 100% | — | 1.0 | 0.10x | 29.5 | FAIL (unificationRate=0) |
| normal | major | high (97) | 10 | 0% | 100% | — | 9.1 | 0.81x | 22.4 | FAIL (unificationRate=0) |
| normal | mid | low (75) | 10 | 0% | 100% | — | 5.9 | 1.08x | 22.2 | FAIL (survivalRate=1) |
| normal | mid | mid (88) | 10 | 0% | 100% | — | 12.4 | 1.94x | 29.8 | FAIL (unificationRate=0) |
| normal | mid | high (97) | 10 | 0% | 100% | — | 18.1 | 2.96x | 14.9 | FAIL (unificationRate=0) |
| normal | weak | low (75) | 10 | 0% | 100% | — | 1.0 | 0.51x | 25.4 | PASS |
| normal | weak | mid (88) | 10 | 0% | 100% | — | 1.3 | 0.68x | 25.8 | FAIL (survivalRate=1) |
| normal | weak | high (97) | 10 | 0% | 100% | — | 1.2 | 0.74x | 32.1 | FAIL (meanGrowthMultiple=0.74, unificationRate=0) |
| easy | major | mid (88) | 10 | 0% | 100% | — | 36.4 | 3.76x | 14.7 | FAIL (unificationRate=0) |
| easy | mid | mid (88) | 10 | 0% | 100% | — | 34.9 | 6.36x | 19.1 | FAIL (unificationRate=0) |
| easy | weak | mid (88) | 10 | 0% | 100% | — | 6.7 | 3.44x | 34.5 | FAIL (unificationRate=0) |
| hard | major | mid (88) | 10 | 0% | 100% | — | 1.0 | 0.11x | 31.0 | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 10 | 0% | 100% | — | 8.4 | 1.43x | 31.7 | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 10 | 0% | 100% | — | 1.7 | 0.96x | 24.2 | PASS |

## 최대 horizon 최종 결과

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| normal | major | low | 0% | 30% | 1.0 | 0.12x |
| normal | major | mid | 0% | 10% | 0.1 | 0.01x |
| normal | major | high | 0% | 40% | 12.7 | 1.43x |
| normal | mid | low | 0% | 40% | 4.9 | 1.17x |
| normal | mid | mid | 20% | 90% | 18.5 | 3.36x |
| normal | mid | high | 30% | 100% | 29.5 | 5.88x |
| normal | weak | low | 0% | 0% | 0.0 | 0.00x |
| normal | weak | mid | 0% | 10% | 0.3 | 0.17x |
| normal | weak | high | 0% | 10% | 0.2 | 0.14x |
| easy | major | mid | 90% | 100% | 39.8 | 4.02x |
| easy | mid | mid | 80% | 100% | 36.8 | 6.81x |
| easy | weak | mid | 10% | 80% | 17.7 | 11.79x |
| hard | major | mid | 0% | 0% | 0.0 | 0.00x |
| hard | mid | mid | 0% | 70% | 9.7 | 1.55x |
| hard | weak | mid | 0% | 10% | 0.4 | 0.30x |
