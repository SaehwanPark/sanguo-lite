# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 / 최대 168개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 297.9s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 c2e163d009fbbf93d892e2e3ff58fec14b97ec63
- 작업 diff SHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, 설정 SHA-256: 73f180dff9ea1471ed7b547ba723e4664686305effa67e69cd1e7c8c499b34fe
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=coarse --turns=168 --comparison-horizon=96 --seed-start=5100 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-02-config.json --output=artifacts/simulation-audit/p5/5b-coarse-candidate-02
- 목표 밴드 적합: **2/15**, 총 이탈 오차(Loss): `7.5357`, 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - Loss 7.5357 > 0.45
  - hard:major:mid unification 0% < 20%
- 20%p 이상 역전(하드): **PASS** (0건)
- 10%p 국소 역전: **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 13건
- 구조 실패: 0건

| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 10 | 0% | 100% | — | 13.5 | 1.68x | 30.4 | FAIL (unificationRate=0) |
| normal | major | mid (88) | 10 | 0% | 100% | — | 21.0 | 2.26x | 34.4 | FAIL (unificationRate=0) |
| normal | major | high (97) | 10 | 0% | 100% | — | 28.9 | 3.35x | 22.8 | FAIL (unificationRate=0) |
| normal | mid | low (75) | 10 | 0% | 100% | — | 9.0 | 2.02x | 33.7 | FAIL (survivalRate=1) |
| normal | mid | mid (88) | 10 | 0% | 100% | — | 31.6 | 6.28x | 13.2 | FAIL (unificationRate=0) |
| normal | mid | high (97) | 10 | 0% | 100% | — | 23.7 | 4.72x | 33.6 | FAIL (unificationRate=0) |
| normal | weak | low (75) | 10 | 0% | 100% | — | 1.0 | 0.70x | 25.1 | PASS |
| normal | weak | mid (88) | 10 | 0% | 100% | — | 1.3 | 0.92x | 36.2 | FAIL (survivalRate=1) |
| normal | weak | high (97) | 10 | 0% | 100% | — | 1.1 | 0.78x | 46.8 | FAIL (meanGrowthMultiple=0.784, unificationRate=0) |
| easy | major | mid (88) | 10 | 0% | 100% | — | 39.0 | 4.69x | 14.0 | FAIL (unificationRate=0) |
| easy | mid | mid (88) | 10 | 0% | 100% | — | 38.1 | 7.92x | 11.8 | FAIL (unificationRate=0) |
| easy | weak | mid (88) | 10 | 0% | 100% | — | 2.0 | 1.21x | 96.0 | FAIL (meanGrowthMultiple=1.205, unificationRate=0) |
| hard | major | mid (88) | 10 | 0% | 100% | — | 2.3 | 0.28x | 35.0 | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 10 | 0% | 100% | — | 18.0 | 3.48x | 21.3 | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 10 | 0% | 100% | — | 1.5 | 1.09x | 48.1 | PASS |

## 최대 horizon 최종 결과

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| normal | major | low | 0% | 80% | 14.9 | 1.89x |
| normal | major | mid | 50% | 80% | 25.7 | 2.98x |
| normal | major | high | 50% | 90% | 31.9 | 3.85x |
| normal | mid | low | 0% | 80% | 9.0 | 1.98x |
| normal | mid | mid | 50% | 100% | 37.0 | 8.31x |
| normal | mid | high | 10% | 100% | 29.1 | 6.59x |
| normal | weak | low | 0% | 0% | 0.0 | 0.00x |
| normal | weak | mid | 0% | 10% | 0.1 | 0.10x |
| normal | weak | high | 0% | 10% | 0.1 | 0.08x |
| easy | major | mid | 100% | 100% | 40.0 | 4.68x |
| easy | mid | mid | 90% | 100% | 39.6 | 8.03x |
| easy | weak | mid | 0% | 100% | 2.0 | 1.21x |
| hard | major | mid | 0% | 20% | 1.5 | 0.17x |
| hard | mid | mid | 10% | 90% | 25.2 | 5.65x |
| hard | weak | mid | 0% | 30% | 2.1 | 1.37x |
