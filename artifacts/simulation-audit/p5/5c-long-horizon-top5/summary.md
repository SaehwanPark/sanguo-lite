# 책사 지력·난이도 밸런스 감사 리포트 (diagnostic)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 / 최대 192개월, 시드 17300..17309 (10판/셀, 총 50판), 소요 84.5s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 476bfd964dcd7e4edbf1b6d1572756e0e9c909d3
- 작업 diff SHA-256: dd6533000145eea743d90a4e966ca08cd06415b4365eddf8453ca7cd3f26920e, 설정 SHA-256: 73f180dff9ea1471ed7b547ba723e4664686305effa67e69cd1e7c8c499b34fe
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=diagnostic --turns=192 --comparison-horizon=96 --seed-start=17300 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-02-config.json --cells=easy:weak:mid,hard:weak:mid,normal:weak:high,normal:weak:mid,hard:major:mid --output=artifacts/simulation-audit/p5/5c-long-horizon-top5
- 목표 밴드 적합: **1/5**, 총 이탈 오차(Loss): `1.746`, 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - Loss 1.746 > 0.45
  - hard:major:mid unification 0% < 20%
- 20%p 이상 역전(하드): **PASS** (0건)
- 10%p 국소 역전: **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 4건
- 구조 실패: 0건

| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| easy | weak | mid (88) | 10 | 0% | 100% | — | 4.1 | 2.64x | 87.5 | FAIL (meanGrowthMultiple=2.641, unificationRate=0) |
| hard | weak | mid (88) | 10 | 0% | 100% | — | 1.2 | 0.81x | 50.1 | PASS |
| normal | weak | high (97) | 10 | 0% | 100% | — | 1.1 | 0.82x | 46.0 | FAIL (meanGrowthMultiple=0.818, unificationRate=0) |
| normal | weak | mid (88) | 10 | 0% | 100% | — | 1.3 | 0.86x | 45.3 | FAIL (survivalRate=1) |
| hard | major | mid (88) | 10 | 0% | 100% | — | 6.7 | 0.66x | 30.0 | FAIL (unificationRate=0) |

## 최대 horizon 최종 결과

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| easy | weak | mid | 0% | 100% | 5.5 | 3.80x |
| hard | weak | mid | 0% | 10% | 0.2 | 0.10x |
| normal | weak | high | 0% | 0% | 0.0 | 0.00x |
| normal | weak | mid | 0% | 20% | 0.4 | 0.28x |
| hard | major | mid | 0% | 40% | 10.2 | 1.38x |
