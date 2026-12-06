# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 / 최대 168개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 99.0s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 1a40268cf0d6f9a7473a40bc49f27b4e14a252a9
- 작업 diff SHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, 설정 SHA-256: 06144b5eaf5420fc6c54ce3525aa763339dd361b5c02259914db8d237ae9c041
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=coarse --turns=168 --comparison-horizon=96 --seed-start=5100 --seed-count=10 --workers=10 --verify-replay --output=artifacts/simulation-audit/p5/5a-baseline-v1.51.0
- 목표 밴드 적합: **1/15**, 총 이탈 오차(Loss): `10.1773`, 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - 89 structural failures
  - Loss 10.1773 > 0.45
  - hard:major:mid unification 0% < 20%
  - hard:major:mid survival 0% < 35%
- 20%p 이상 역전(하드): **PASS** (0건)
- 10%p 국소 역전: **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 14건
- 구조 실패: 89건

| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 10 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (unificationRate=0) |
| normal | major | mid (88) | 10 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (unificationRate=0) |
| normal | major | high (97) | 10 | 0% | 90% | — | 16.3 | 1.79x | 22.9 | FAIL (unificationRate=0) |
| normal | mid | low (75) | 10 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (survivalRate=0) |
| normal | mid | mid (88) | 10 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (survivalRate=0, unificationRate=0) |
| normal | mid | high (97) | 10 | 0% | 60% | — | 13.7 | 2.59x | 14.1 | FAIL (survivalRate=0.6, unificationRate=0) |
| normal | weak | low (75) | 10 | 0% | 100% | — | 2.4 | 1.67x | 23.8 | FAIL (meanGrowthMultiple=1.674) |
| normal | weak | mid (88) | 10 | 0% | 90% | — | 1.1 | 0.80x | 37.5 | FAIL (survivalRate=0.9) |
| normal | weak | high (97) | 10 | 0% | 90% | — | 0.9 | 0.63x | 37.3 | FAIL (meanGrowthMultiple=0.628, unificationRate=0) |
| easy | major | mid (88) | 10 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (unificationRate=0) |
| easy | mid | mid (88) | 10 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (unificationRate=0, survivalRate=0) |
| easy | weak | mid (88) | 10 | 0% | 100% | — | 2.0 | 1.21x | 96.0 | FAIL (meanGrowthMultiple=1.205, unificationRate=0) |
| hard | major | mid (88) | 10 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (unificationRate=0, survivalRate=0) |
| hard | mid | mid (88) | 10 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (unificationRate=0, survivalRate=0) |
| hard | weak | mid (88) | 10 | 0% | 80% | — | 1.3 | 1.03x | 26.4 | PASS |

## 최대 horizon 최종 결과

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| normal | major | low | 0% | 0% | 0.0 | 0.00x |
| normal | major | mid | 0% | 0% | 0.0 | 0.00x |
| normal | major | high | 20% | 50% | 18.4 | 2.44x |
| normal | mid | low | 0% | 0% | 0.0 | 0.00x |
| normal | mid | mid | 0% | 0% | 0.0 | 0.00x |
| normal | mid | high | 10% | 60% | 17.1 | 3.69x |
| normal | weak | low | 0% | 10% | 2.4 | 1.80x |
| normal | weak | mid | 0% | 20% | 0.4 | 0.27x |
| normal | weak | high | 0% | 20% | 0.2 | 0.17x |
| easy | major | mid | 0% | 0% | 0.0 | 0.00x |
| easy | mid | mid | 0% | 0% | 0.0 | 0.00x |
| easy | weak | mid | 0% | 100% | 2.0 | 1.21x |
| hard | major | mid | 0% | 0% | 0.0 | 0.00x |
| hard | mid | mid | 0% | 0% | 0.0 | 0.00x |
| hard | weak | mid | 0% | 10% | 0.6 | 0.46x |
