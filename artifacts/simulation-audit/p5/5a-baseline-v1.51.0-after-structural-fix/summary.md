# 책사 지력·난이도 밸런스 감사 리포트 (coarse)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 / 최대 168개월, 시드 5100..5109 (10판/셀, 총 150판), 소요 261.8s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 6ee8c86d79a5ca3891fcf730976508c1411311f8
- 작업 diff SHA-256: 06c0811044bc83c68ece63fc33b8524080b78a95ab59700ec746731cdc3e28b5, 설정 SHA-256: 06144b5eaf5420fc6c54ce3525aa763339dd361b5c02259914db8d237ae9c041
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=coarse --turns=168 --comparison-horizon=96 --seed-start=5100 --seed-count=10 --workers=10 --verify-replay --output=artifacts/simulation-audit/p5/5a-baseline-v1.51.0-after-structural-fix
- 목표 밴드 적합: **1/15**, 총 이탈 오차(Loss): `8.171`, 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - Loss 8.171 > 0.45
  - hard:major:mid unification 0% < 20%
- 20%p 이상 역전(하드): **PASS** (0건)
- 10%p 국소 역전: **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 14건
- 구조 실패: 0건

| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| normal | major | low (75) | 10 | 0% | 100% | — | 13.0 | 1.54x | 30.6 | FAIL (unificationRate=0) |
| normal | major | mid (88) | 10 | 0% | 100% | — | 6.0 | 0.70x | 39.7 | FAIL (unificationRate=0) |
| normal | major | high (97) | 10 | 0% | 100% | — | 18.0 | 2.00x | 24.3 | FAIL (unificationRate=0) |
| normal | mid | low (75) | 10 | 0% | 100% | — | 9.8 | 2.15x | 32.2 | FAIL (survivalRate=1) |
| normal | mid | mid (88) | 10 | 0% | 100% | — | 12.5 | 2.15x | 24.3 | FAIL (unificationRate=0) |
| normal | mid | high (97) | 10 | 0% | 100% | — | 22.7 | 4.27x | 22.7 | FAIL (unificationRate=0) |
| normal | weak | low (75) | 10 | 0% | 100% | — | 2.4 | 1.67x | 23.8 | FAIL (meanGrowthMultiple=1.674) |
| normal | weak | mid (88) | 10 | 0% | 100% | — | 1.4 | 1.03x | 46.2 | FAIL (survivalRate=1) |
| normal | weak | high (97) | 10 | 0% | 100% | — | 1.0 | 0.72x | 43.3 | FAIL (meanGrowthMultiple=0.717, unificationRate=0) |
| easy | major | mid (88) | 10 | 0% | 100% | — | 39.0 | 4.50x | 11.1 | FAIL (unificationRate=0) |
| easy | mid | mid (88) | 10 | 0% | 100% | — | 36.6 | 7.61x | 15.9 | FAIL (unificationRate=0) |
| easy | weak | mid (88) | 10 | 0% | 100% | — | 2.0 | 1.21x | 96.0 | FAIL (meanGrowthMultiple=1.205, unificationRate=0) |
| hard | major | mid (88) | 10 | 0% | 100% | — | 1.0 | 0.13x | 47.6 | FAIL (unificationRate=0) |
| hard | mid | mid (88) | 10 | 0% | 100% | — | 16.0 | 2.99x | 21.8 | FAIL (unificationRate=0) |
| hard | weak | mid (88) | 10 | 0% | 100% | — | 1.5 | 1.17x | 33.0 | PASS |

## 최대 horizon 최종 결과

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| normal | major | low | 0% | 80% | 14.3 | 1.84x |
| normal | major | mid | 0% | 40% | 6.3 | 0.76x |
| normal | major | high | 20% | 60% | 22.0 | 2.90x |
| normal | mid | low | 0% | 100% | 8.9 | 2.02x |
| normal | mid | mid | 20% | 60% | 15.7 | 3.35x |
| normal | mid | high | 20% | 100% | 28.2 | 6.22x |
| normal | weak | low | 0% | 10% | 2.4 | 1.80x |
| normal | weak | mid | 0% | 30% | 0.7 | 0.51x |
| normal | weak | high | 0% | 20% | 0.2 | 0.17x |
| easy | major | mid | 100% | 100% | 40.0 | 4.48x |
| easy | mid | mid | 80% | 100% | 38.6 | 8.35x |
| easy | weak | mid | 0% | 100% | 2.0 | 1.21x |
| hard | major | mid | 0% | 10% | 0.1 | 0.01x |
| hard | mid | mid | 20% | 90% | 19.4 | 4.00x |
| hard | weak | mid | 0% | 10% | 0.6 | 0.46x |
