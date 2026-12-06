# P5 통합 감사 결과

기준선과 시드 계획은 [사전등록](../../../docs/simulation-audit/p5-preregistration.md)에 있다. 모든 JSON/리플레이 파일은 단계별 폴더에 보존했다.

## 최종 판정

- 5A 사전등록, 계측 및 책사 성향 진단을 완료했다. 최초 기준선은 감사 하네스의 TDZ 결함과 반패권 불가침 중 합법 명령 판정 오류 때문에 구조 실패 89건이 났다. 두 결함을 고친 뒤 같은 사전등록 시드 기준선은 구조 실패 0건, 리플레이 150/150이었다. 최초 실패도 진단 자료로 보존했다.
- 5B는 허용된 후보 두 개를 비교하고 후보 2를 동결했다. 후보 1은 늦은 보통 강국·중간 지력 셀을 더 악화시켜 버렸다. 후보 2는 비교 지표 일부를 개선했지만 5C 홀드아웃의 정량 중단선을 넘지 못했다.
- 5C 홀드아웃은 구조 실패 0/270, 리플레이 270/270, 목표 밴드 적합 4/27, Loss 9.6142였다. 96개월 통일은 0/270이고, 최대 168개월 통일은 44/270이었다. `hard:major:mid` 통일률은 0%로 기준 20% 미만이다. Final Stop Rule은 **FAIL**이다. 같은 시드로 재튜닝하지 않았으며 후보 2를 출시 설정으로 채택하지 않는다.
- 5C 개입 비교에서 숙련된 개입이 약소국의 성장 배수를 위임 대비 평균 0.236 높였고 95% 재표집 구간은 [0.040, 0.481]이었다. 중견국은 개입 효과 구간이 0을 포함했다. 단순 개입은 중견국 성장 배수를 위임 대비 3.606 낮췄다 (구간 [-4.884, -2.261]). 표본은 각 정책·세력 10판이므로 실용 비교이지 통계적 입증이 아니다.
- 5D의 구조·리플레이 확인과 플레이 흐름 점검은 완료했다. 강제 정복 스모크는 한 시드의 단일 정책 실행이다. 반패권 연합의 유표는 99개월에, 관도의 조조는 45개월에 패배했고, 적벽의 조조는 7개월에 통일했다. 이는 승리 보장이 아니라 현재 정복 정책의 재현 가능한 결과다.
- 균형 감사의 최종 상태는 **수렴 실패**다. 이 결과를 PASS로 바꾸지 않는다. 조정이 필요하면 새 홀드아웃 시드를 사전등록해야 한다.

## 정오표: 종료 스냅샷 계측 결함 (#161-B1)

- **보존 원칙**: 위 P5 FAIL 판정과 원시 기록은 수정·삭제하지 않고 당시 기록으로 보존한다.
- **결함 경로**: 당시 `scripts/audit-advisor-balance.mjs`는 월중(`afterMonthKey === beforeMonthKey`)에 `state.phase === "ended"`가 되면 `completedTurns`가 증가하지 않아 `snapshots.at(-1)?.turn !== completedTurns` 조건이 `false`가 되었고, 마지막 종료 상태 스냅샷을 누락했다. 이로 인해 96개월 비교(`comparison`)가 직전 월 `ongoing` 스냅샷을 읽어 96개월 통일률·생존률·목표 밴드·Loss·정체·개입/성향 비교 지표를 왜곡할 수 있었다(최종 `outcome`/도시 수 직접 집계는 영향 없음).
- **수정 및 후속**: `#161-B1`에서 월중 종료 시점(`completedTurns + 1`, `endedMidMonth`)과 동일 월 상태 정렬·흡수 상태·정체 상한을 수정하고 회귀 테스트를 추가했다. 현행 출시 설정 기준의 MCP 재검증 및 정오표 영향은 [현행 설정 MCP 기준선 및 교착 원인 진단](../../../docs/simulation-audit/post-p5-baseline-and-diagnosis.md)에 기록했다.

## 단계별 재현 자료

| 단계 | 결과 |
| --- | --- |
| 5A 첫 기준선 | [잘못된 하네스 결과](5a-baseline-v1.51.0/summary.md), [구조 수정 후 기준선](5a-baseline-v1.51.0-after-structural-fix/summary.md), [책사 성향 비교](5a-style-probe-v1.51.0/summary.md) |
| 5B 후보 비교 | [후보 1](5b-coarse-candidate-01/summary.md), [후보 2](5b-coarse-candidate-02/summary.md), [동결 설정](candidate-freeze.md), [선택 근거](coarse-candidate-02-selection.md) |
| 5C 동결 후 검증 | [270판 홀드아웃](5c-holdout-candidate-02/summary.md), [친정·위임 개입 비교](5c-intervene-candidate-02/summary.md), [192개월 장기 진단](5c-long-horizon-top5/summary.md), [문제 셀 진단](5c-problem-cells-top3/summary.md) |
| 5D 세 전역 | [완료한 세 전역 119개월 기록](5d-campaign-replays-119/), [정복 assertion이 실패해 중단된 120개월 실행](5d-campaign-replays/) |

큰 감사 보고서는 `.json.gz`로 저장했다. `gzip -t`로 압축 무결성을 확인했고, 홀드아웃·개입·장기·문제 셀 감사는 `--verify-replay`로 실행했다. 각 요약의 첫 부분에 명령, 버전, 커밋, 작업 diff 및 설정 해시, 시드와 분모가 있다.

5C 홀드아웃 재실행 명령:

```sh
node scripts/audit-advisor-balance.mjs --mode=holdout --turns=168 --comparison-horizon=96 --seed-start=17100 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-02-config.json --output=artifacts/simulation-audit/p5/5c-holdout-candidate-02
```

5C 개입 비교:

```sh
node scripts/audit-advisor-balance.mjs --mode=intervene --turns=168 --comparison-horizon=96 --seed-start=17200 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-02-config.json --output=artifacts/simulation-audit/p5/5c-intervene-candidate-02
```

## 5D 통합 재생 및 브라우저 확인

- `npm run audit:release -- --turns=120 --seeds=1 --output=artifacts/simulation-audit/p5/5d-campaign-replays`는 강제 정복 assertion에서 실패해 반패권 연합 실행만 완료했다. 유표 세력은 99개월째 패배하고 도시 0개가 되어 기대 승리 조건을 충족하지 못했다.
- assertion 없이 모든 전역을 마치는 재생은 `node scripts/audit-release.mjs --turns=119 --seeds=1 --output=artifacts/simulation-audit/p5/5d-campaign-replays-119`로 실행했다. 각 전역은 관찰 2판과 시드 809 정복 1판을 포함한다. 강제 정복 리플레이는 위 표에 적은 결말로 끝났다. 결과 파일은 구조 위반 판정이나 전역 승률 추정이 아니다.
- 격리된 로컬 origin에서 관도 새 캠페인, 직접 명령과 전투, 위임/친정 전환, 설정 키보드 탐색, 금·행동력 비용이 있는 상업 확장, 수동 저장 후 재개/복원이 확인됐다. 1280×800과 1920×1080에서 CSS 뷰포트를 확인했고, 지도와 HUD·명령 패널·전환 기록이 가로로 잘리지 않았다. 두 크기 모두 화면이 보이는 상태에서 효과음 시험으로 오디오 소스가 실제 시작되는 것을 확인했다.
- `node scripts/smoke-cdp.mjs 49290 1280x800`은 격리 Chrome이 백그라운드/hidden 상태라 앱의 오디오가 시작되지 않아 실패했다. 뷰포트 적용은 성공했지만 숨겨진 target의 음향 확인은 불가능했다. 도구는 이 제한을 명시적으로 진단한다. 위의 실제 보이는 UI 확인은 별도의 CUA 브라우저에서 수행했다.

## 남은 검토 질문

AI 확인으로 대체하기 어려운 플레이 감각은 비동기 검토 대상으로 남긴다.

- 플레이어가 위임에서 친정으로 전환할 때 한 달 행동력과 자원 지출이 전략 대안을 이해하기 쉽게 보여주는가?
- 직접 명령 한 번이 실제 정세 변화와 다음 선택을 만들며, 전역별 반복 구간이 지루해지지 않는가?
