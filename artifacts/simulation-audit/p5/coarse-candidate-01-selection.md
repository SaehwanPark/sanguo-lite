# Coarse 후보 1 사전 선택

- 기준선: `5a-baseline-v1.51.0-after-structural-fix/report.json.gz`, 커밋 `23b1710` 직전 P5 계측·규칙 수정과 함께 실행한 결과.
- 기준선 요약: 구조 실패 `0/150`, 리플레이 검증 `150/150`, 96개월 목표 밴드 `1/15`, 총 제곱 손실 `8.171`, 20%p 이상 역전 `0`, 10%p 국소 역전 `0`.
- 실행: `node scripts/audit-advisor-balance.mjs --mode=coarse --turns=168 --comparison-horizon=96 --seed-start=5100 --seed-count=10 --workers=10 --verify-replay --config=artifacts/simulation-audit/p5/coarse-candidate-01-config.json --output=artifacts/simulation-audit/p5/5b-coarse-candidate-01`
- 유일한 변경은 `baseMarchThreshold`를 `0.62`에서 `0.56`으로 낮추는 것이다. 이 값은 v1 계열 프로필에서 사용했던 승인 범위 안의 과거 값이다. 전선 공격의 승산 기준을 낮추면 정체와 늦은 영토 통합이 줄어드는지 확인한다.
- 목적은 96개월 통일·성장·생존 목표의 개선을 측정하는 것이다. 같은 Coarse 시드 5100–5109의 첫 기준선과 비교하며, 홀드아웃 시드는 사용하지 않는다. 구조 실패, 밴드 손실, 고난도 중견 통일률, 10/20%p 역전이 나빠지면 후보를 채택하지 않는다.
