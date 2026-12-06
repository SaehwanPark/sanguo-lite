# P5 이후 독립 시드 통합 플레이 경험 감사 (#164)

- 작성일: 2026-12-06
- 대상 버전: v1.51.5 (동결된 게임 규칙/밸런스 기준: v1.51.4 `e97d600d5fea7559d9a1aec765436011ea7e0e42`, `ADVISOR_BALANCE_CONFIG` 해시 `06144b5eaf5420fc6c54ce3525aa763339dd361b5c02259914db8d237ae9c041`)
- 실행 방식: 프로젝트 MCP (`--engine=mcp --verify-replay`), 미사용 홀드아웃 시드 `18100..18104` (관도 6셀 × 5시드 = 30판, 타 전역 2개 × 3시드 = 6판, 개입 비교 18판, 체크포인트 분기)
- 관련 문서: [총체적 감사 및 실행 보고서](post-p5-player-experience-review.md) · [B3 기준선 및 시드 동결](post-p5-baseline-and-diagnosis.md) · [D 후반 진행성 감사](post-p5-endgame-and-balance-audit.md)

## 1. E1: 군주 개입의 실제 가치 (체크포인트 분기 및 짝 비교)

### 1.1 MCP `intervene` 96개월 교차 검증 (시드 `18100..18102`, 구조 실패 0/18)

| 세력 | 정책 | 생존률 | 평균 도시 | 성장 배수 | 개입 명령 | 짝 차이 (대 위임) |
| --- | --- | ---: | ---: | ---: | --- | --- |
| `weak` (유비 보통/88) | `advisor_auto` (위임) | 0% | 0.0 | 0.00x | — | 기준 |
| `weak` (유비 보통/88) | `ruler_intervene` | **33%** | **1.0** | **0.79x** | `negotiate:27, march:1` | 생존 `+0.333`, 성장 `+0.788` |
| `weak` (유비 보통/88) | `naive_intervene` | 0% | 0.0 | 0.00x | `march:60, setCityDelegation:244` | `+0.000` |
| `mid` (유표 보통/88) | `advisor_auto` (위임) | 100% | 18.3 | 3.09x | — | 기준 |
| `mid` (유표 보통/88) | `ruler_intervene` | 100% | **20.0** | **3.96x** | `assignAdvisor:3, march:18` | 도시 `+1.667 [-12, +21]`, 성장 `+0.864` |
| `mid` (유표 보통/88) | `naive_intervene` | **33%** | **2.3** | **0.41x** | `march:131, setCityDelegation:2286` | 도시 `-16 [-20, -9]`, 성장 `-2.685` |

### 1.2 동일 체크포인트 6개 분기 요약 (약소/중견/강국 및 3전역)

1. **관도 유표 보통/88 (`18100` @12m, +12m)**: 위임(`10도시, 126,520명`) vs 합리적 동맹(`negotiate(alliance)`, `10도시, 115,193명`) vs 근시안적 선전포고(`declareHostility(fac_liu_bei)`, `10도시, 금 -370`) — 전선 확장 비용 차이 확인.
2. **반동탁 조조 보통/88 (`18100` @12m, +12m)**: 위임(동맹 1, 금 21,913) vs 합리적 동맹 추가(`negotiate(alliance)`, 동맹 **2**, 금 25,433) vs 근시안적 동맹 파기(`breakAlliance(fac_yuan)`, 동맹 **0**, 외교 고립).
3. **적벽 유비 보통/88 (`18100` @0m, +6m — 위임이 더 좋은 사례)**: 위임(**1도시 7,537명 생존, 동맹 1 유지**) vs 근시안적 동맹 파기(`breakAlliance(fac_sun_quan)`, **멸망**) vs 무리한 원거리 동맹 지출(`negotiate(alliance)`, 금 소진 후 **멸망**).
4. **관도 유비 보통/88 (`18101` @6m, +6m)**: 위임(`3도시 23,264명`) vs 무리한 동맹 지출(`2도시 31,500명` — 방어 집중과 확장 간 비용·효과 분기).
5. **관도 유비 보통/88 (`18100..18102` `intervene`)**: 위임(0% 생존) vs 위기 시 군주의 직접 휴전 협상(`negotiate` — 3판 중 1판 구출, 위임만으로는 놓친 생존 이득) vs 무모한 출진(`naive_intervene`, 0% 생존).
6. **관도 유표 보통/88 (`18100..18102` `intervene`)**: 위임만으로도 100% 생존하는 판에서 합리적 기회 포착은 최대 `+21`도시 이득을 내기도 하고, 일부 시드에서는 위임 그대로 두는 편이 `-12`도시 손실을 피함(위임이 더 좋은 반례와 친정 이득 공존).

## 2. E2: 미사용 독립 시드(`18100..18104`) 통합 검증

홀드아웃 결과에 맞춘 재튜닝 없이 동결 설정(`v1.51.4`)을 1회 실행했다.

### 2.1 관도 대치 (`scen_guandu_realm_200`, 5시드 `18100..18104`, 최대 168개월)

| 셀 | 96m 생존/통일 | 96m 평균 도시 (성장) | 168m 생존/통일 | 168m 평균 도시 (성장) | §4 기준 판정 |
| --- | --- | --- | --- | --- | --- |
| `easy:weak:mid` | **100%** / 0% | **10.8 (6.56x)** | **100%** / 0% | **19.8 (12.91x)** | **약소국 쉬움 성장 충족** (5/5 순증) |
| `easy:major:mid` | **100% / 100%** | **40.0 (4.16x)** | **100% / 100%** | **40.0 (4.16x)** | **충족** (평균 71.4m, 36도시→통일 8~14m) |
| `normal:mid:mid` | **100%** / 0% | **18.2 (3.17x)** | **100%** / 20% | **33.8 (7.53x)** | **중견국 양호** (36도시→통일 17~21m) |
| `normal:major:mid` | **20%** / 0% | 1.6 (0.21x) | **20%** / 0% | 0.4 (0.07x) | **미달** (120m 1/5 생존, §4 기준 3/5 미만) |
| `normal:weak:high` | 0% / 0% | 0.0 (0.00x) | 0% / 0% | 0.0 (0.00x) | **미달** (5/5 멸망) |
| `hard:major:mid` | 0% / 0% | 0.0 (0.00x) | 0% / 0% | 0.0 (0.00x) | **미달** (어려움 도전 유지, 생존 0%) |

### 2.2 타 전역 (`18100..18102`, 3시드, 96개월)

| 시나리오 / 세력 | 결말 (@월) | 도시 변화 | 최대 정체 | 리플레이 일치 |
| --- | --- | --- | ---: | --- |
| `scen_coalition_realm_190` (`fac_cao`, normal/88) | 3/3 `ongoing` @96m | `4 → 10 / 8 / 13` | 16~32m | 3/3 |
| `scen_red_cliffs_realm_208` (`fac_liu_bei`, normal/88) | 3/3 `defeat` @5~6m | `1 → 0` | 5~6m | 3/3 |

## 3. 남은 위험 및 F 보존 목록

- **남은 위험 (후속 과제)**: `normal:major:mid` 보통 난이도 조조 위임이 독립 시드에서 4/5판 다전선 소모전으로 붕괴하고, `normal:weak:high` 및 적벽 유비(`scen_red_cliffs_realm_208`)가 초반 대국 압박에서 생존하지 못하는 한계가 남아 있다. 이는 별도 후속 밸런스/외교 슬라이스로 다룬다.
- **F 보존 대상**: `docs/simulation-audit/` 내 모든 감사 요약 문서(`post-p5-player-experience-review.md`, `post-p5-baseline-and-diagnosis.md`, `post-p5-endgame-and-balance-audit.md`, `post-p5-final-verification.md`), `p5-preregistration.md`, 그리고 각 단계의 재현 명령·시드·해시 기록.

## 재현 명령

```sh
node scripts/audit-advisor-balance.mjs --engine=mcp --mode=diagnostic --turns=168 --comparison-horizon=96 --seed-start=18100 --seed-count=5 --cells=easy:weak:mid,normal:weak:high,normal:major:mid,hard:major:mid,normal:mid:mid,easy:major:mid --workers=6 --verify-replay
node scripts/audit-advisor-balance.mjs --engine=mcp --mode=intervene --turns=96 --comparison-horizon=96 --seed-start=18100 --seed-count=3 --workers=6 --verify-replay
```
