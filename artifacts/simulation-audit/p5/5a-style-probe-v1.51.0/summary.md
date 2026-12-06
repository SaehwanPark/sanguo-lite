# 책사 성향 비교 리포트

- 시나리오: `scen_guandu_realm_200`, 중견/보통/지력 88, 96개월 비교 / 최대 168개월, 같은 시드 17500..17509 (10회/성향)
- 앱/Node: 1.51.0 / v26.14.0, 커밋 21d38ee5145e80a1b11df8b8adf29e9dc1b4ecc4
- 작업 diff SHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, 설정 SHA-256: 06144b5eaf5420fc6c54ce3525aa763339dd361b5c02259914db8d237ae9c041
- 실행: /opt/homebrew/Cellar/node/26.14.0_1/bin/node /Volumes/research/gitrepos/sanguo-lite/scripts/audit-advisor-balance.mjs --mode=style-probe --turns=168 --comparison-horizon=96 --seed-start=17500 --seed-count=10 --workers=10 --verify-replay --output=artifacts/simulation-audit/p5/5a-style-probe-v1.51.0
- 구조적 실행: **PASS** (0건)

| 성향 | 분모/시도 | 생존률 | 통일률 | 평균 도시 | 성장 배수 | 명령 분포/판 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| offensive | 10/10 | 100% | 0% | 17.5 | 2.89x | aiAction:651.3, approveStrategyPolicy:81.2, assignAdvisor:1, attackBattleUnit:1463.3, breakAlliance:0.1, chooseEvent:23.6, declareHostility:2.1, endBattleTurn:1463.3, endTurn:91.3, march:26.9, moveBattleUnit:437.1, negotiate:2.4, recruitGeneral:21.3, retreatBattle:0.9, rewardGeneral:9.3, setBattleControl:69.7, shootBattleUnit:792.6, useBattleTactic:156.3 |
| domestic | 10/10 | 100% | 0% | 20.1 | 3.69x | aiAction:625.8, approveStrategyPolicy:90.2, assignAdvisor:1, attackBattleUnit:1392.5, breakAlliance:0.6, chooseEvent:25.2, declareHostility:2.1, endBattleTurn:1378.7, endTurn:96, march:26.9, moveBattleUnit:434.7, negotiate:2.3, recruitGeneral:29.3, retreatBattle:0.6, rewardGeneral:12.6, setBattleControl:66.4, shootBattleUnit:771.8, useBattleTactic:168.7 |
| defensive | 10/10 | 100% | 0% | 19.5 | 4.08x | aiAction:630.4, approveStrategyPolicy:96, assignAdvisor:1, attackBattleUnit:1262.3, breakAlliance:0.4, chooseEvent:23, declareHostility:1.6, endBattleTurn:1277.4, endTurn:96, march:22.6, moveBattleUnit:389.2, negotiate:3.7, recruitGeneral:21.1, retreatBattle:0.9, rewardGeneral:8.7, setBattleControl:61.9, shootBattleUnit:719.4, useBattleTactic:133.1 |
| diplomatic | 10/10 | 100% | 0% | 18.5 | 3.09x | aiAction:668.9, approveStrategyPolicy:85.8, assignAdvisor:1, attackBattleUnit:1566.2, breakAlliance:0.4, chooseEvent:27.8, declareHostility:1.6, endBattleTurn:1517.2, endTurn:95.4, march:28.3, moveBattleUnit:481, negotiate:1.9, recruitGeneral:52.6, retreatBattle:1.2, rewardGeneral:25.2, setBattleControl:73.6, shootBattleUnit:884, useBattleTactic:155.8 |
| balanced | 10/10 | 100% | 0% | 17.7 | 3.23x | aiAction:610.4, approveStrategyPolicy:91.1, assignAdvisor:1, attackBattleUnit:1556.7, breakAlliance:0.4, chooseEvent:26.8, declareHostility:1.6, endBattleTurn:1537.4, endTurn:96, march:29.2, moveBattleUnit:462.7, negotiate:1.9, recruitGeneral:32.8, retreatBattle:1.1, rewardGeneral:14, setBattleControl:73.4, shootBattleUnit:816.9, useBattleTactic:150.8 |

- offensive 대 balanced (짝 n=10): 도시 -0.2 [-6.9, 6.3], 성장 -0.334 [-1.719, 0.878]
- domestic 대 balanced (짝 n=10): 도시 +2.4 [-5.7, 10.2], 성장 +0.46 [-1.277, 1.947]
- defensive 대 balanced (짝 n=10): 도시 +1.8 [-7.7, 11], 성장 +0.859 [-1.351, 2.916]
- diplomatic 대 balanced (짝 n=10): 도시 +0.8 [-8, 10.2], 성장 -0.136 [-1.888, 1.645]

성향별 행동 차이 탐색 결과이며 통계적 유의성이나 승률 최적화 판정으로 해석하지 않는다.
