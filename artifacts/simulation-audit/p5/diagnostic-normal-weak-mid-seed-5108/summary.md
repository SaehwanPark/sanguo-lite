# 책사 지력·난이도 밸런스 감사 리포트 (diagnostic)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 / 최대 168개월, 시드 5108..5108 (1판/셀, 총 1판), 소요 3.0s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 6ee8c86d79a5ca3891fcf730976508c1411311f8
- 작업 diff SHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, 설정 SHA-256: 06144b5eaf5420fc6c54ce3525aa763339dd361b5c02259914db8d237ae9c041
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=diagnostic --turns=168 --comparison-horizon=96 --seed-start=5108 --seed-count=1 --cells=normal:weak:mid --workers=1 --verify-replay --output=artifacts/simulation-audit/p5/diagnostic-normal-weak-mid-seed-5108
- 목표 밴드 적합: **0/1**, 총 이탈 오차(Loss): `0.0625`, 판정: **FAIL**
- Final Stop Rule: **FAIL**
  - 1 structural failures
- 20%p 이상 역전(하드): **PASS** (0건)
- 10%p 국소 역전: **허용** (0건, 최대 2건)
- 대상 셀 밴드 미적합: 1건
- 구조 실패: 1건

| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| normal | weak | mid (88) | 1 | 0% | 0% | — | 0.0 | 0.00x | 0.0 | FAIL (survivalRate=0) |

## 최대 horizon 최종 결과

| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| normal | weak | mid | 0% | 0% | 0.0 | 0.00x |
