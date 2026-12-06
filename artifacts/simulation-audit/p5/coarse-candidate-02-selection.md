# Coarse 후보 2 사전 선택

- 첫 기준선은 구조 실패 `0/150`, 리플레이 재검증 `150/150`, 96개월 목표 밴드 `1/15`, 총 제곱 손실 `8.171`이었다.
- 후보 1은 구조 실패 `0/150`, 목표 밴드 `2/15`, 총 손실 `4.4226`, 하드 역전 `0`, 국소 역전 `0`이었다. 다만 96개월 통일은 모든 셀에서 `0/10`이었고, 보통/어려움 강국 중간 지력의 168개월 평균 영토는 각각 기준선 `6.3/0.1`에서 `0.1/0.0`으로 더 악화됐다. 전역 공격 임계값을 낮추는 안은 채택하지 않는다.
- 마지막 허용 후보는 전역 임계값 `0.62`를 기준선으로 복원하고, 중간 지력 책사의 기존 v1.25 프로필에서 선택 일관성(`policyTemperature: 1.6`), 전술 추정(`tacticalSkill: 0.8`), 공격 오차(`attackMarginNoise: 0.03`)만 가져온다. 더 정확한 전투 판단이 주요 지력 밴드의 약소국 조기 붕괴와 통일 지연을 줄이는지 확인한다.
- 실행: `node scripts/audit-advisor-balance.mjs --mode=coarse --turns=168 --comparison-horizon=96 --seed-start=5100 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-02-config.json --output=artifacts/simulation-audit/p5/5b-coarse-candidate-02`
- 측정은 같은 Coarse 15셀과 5100–5109를 사용한다. 구조 실패, 리플레이 불일치, 하드 역전, 96개월 밴드 손실과 최종 진행성을 함께 비교한다. 이후에는 이 후보로 5C 신규 홀드아웃을 한 번만 실행하며 재튜닝하지 않는다.
