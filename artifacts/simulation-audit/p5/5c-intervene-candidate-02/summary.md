# 군주 개입 교차 검증 리포트 (intervene)

- 시나리오: `scen_guandu_realm_200`, 96개월 비교 스냅샷 / 최대 168개월, 시드 17200..17209 (10판/정책/세력), 소요 115.2s
- 앱/Node: 1.51.0 / v26.14.0, 커밋 476bfd964dcd7e4edbf1b6d1572756e0e9c909d3
- 작업 diff SHA-256: dd6533000145eea743d90a4e966ca08cd06415b4365eddf8453ca7cd3f26920e, 설정 SHA-256: 73f180dff9ea1471ed7b547ba723e4664686305effa67e69cd1e7c8c499b34fe
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=intervene --turns=168 --comparison-horizon=96 --seed-start=17200 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-02-config.json --output=artifacts/simulation-audit/p5/5c-intervene-candidate-02
- 구조적 실행: **PASS** (0건)

| 세력 | 정책 | 분모/시도 | 생존률 | 통일률 | 평균 도시 | 성장 배수 | 명령/판 | 개입 명령 | 금/군량 변화 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| weak | advisor_auto | 10/10 | 100% | 0% | 1.1 | 0.74x | 2209.5 | — | 16924.9 / -5330.3 |
| weak | ruler_intervene | 10/10 | 100% | 0% | 1.3 | 0.98x | 3047.8 | march:1, negotiate:205, setCityDelegation:1 | 48305.5 / -470 |
| weak | naive_intervene | 10/10 | 100% | 0% | 1.2 | 0.47x | 1201.6 | march:134, setCityDelegation:107 | 14825 / -200 |
| mid | advisor_auto | 10/10 | 100% | 0% | 23.8 | 4.67x | 5049.8 | — | 57838.5 / 204379.3 |
| mid | ruler_intervene | 10/10 | 100% | 0% | 21.8 | 4.33x | 4681.7 | assignAdvisor:15, march:43, negotiate:6, setCityDelegation:44 | 100215.8 / 183570.1 |
| mid | naive_intervene | 10/10 | 100% | 0% | 5 | 1.06x | 4055.1 | march:408, setCityDelegation:5847 | 285681.1 / 20306.5 |

## 같은 시드의 짝 차이

- weak/ruler_intervene 대 위임: 생존 +0 [0, 0], 통일 +0 [0, 0], 성장 +0.236 [0.04, 0.481], 도시 +0.2 [-0.2, 0.6]; n=10
- weak/naive_intervene 대 위임: 생존 +0 [0, 0], 통일 +0 [0, 0], 성장 -0.269 [-0.475, -0.028], 도시 +0.1 [-0.2, 0.4]; n=10
- mid/ruler_intervene 대 위임: 생존 +0 [0, 0], 통일 +0 [0, 0], 성장 -0.335 [-1.989, 1.302], 도시 -2 [-10.7, 6]; n=10
- mid/naive_intervene 대 위임: 생존 +0 [0, 0], 통일 +0 [0, 0], 성장 -3.606 [-4.884, -2.261], 도시 -18.8 [-24.9, -12.2]; n=10

95% 재표집 구간을 포함한 짝 차이이며 n=10의 실용 비교다. 자동 PASS는 구조적 실행만 뜻하고 정책 효용은 수치와 개별 시드로 판단한다.
