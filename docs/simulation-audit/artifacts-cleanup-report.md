# artifacts 저장소 경량화 및 재발 방지 보고 (#165)

- 작성일: 2026-12-06
- 대상 버전: v1.51.5 (문서/산출물 정리이므로 버전 유지)
- 관련 문서: [총체적 감사 및 실행 보고서 §6.F](post-p5-player-experience-review.md#f-artifact-저장소-정리-및-재발-방지) · [E 통합 검증 보고서](post-p5-final-verification.md)

## 1. F1/F2: 정리 전후 비교

| 구분 | 정리 전 (`532e198`) | 정리 후 | 절감 |
| --- | ---: | ---: | ---: |
| `artifacts/` 추적 파일 수 | 629개 | **167개** | -462개 |
| `artifacts/` 체크아웃 용량 | 292,748 KB (~285.9 MiB) | **16,912 KB (~16.5 MiB)** | **-275,836 KB (-94.2%)** |
| Git 객체 팩 비용 | loose 1,593개 (189.77 MiB) + pack 1개 (62.67 MiB) | 이력 재작성 없음 (동일 이력 유지) | — |

- **삭제한 대상 (462개)**: 언제든 재현 명령·시드로 재생성 가능한 대량 리플레이(`.replay.json.gz`, `.json.gz`, `.gz`)와 100 KB 초과 대량 `report.json` (`p4a-intelligence`, `p4b-council`, `p5`, `playtest`, `diplomacy` 등).
- **보존한 대상 (167개)**:
  - 테스트 fixture 2개: `artifacts/simulation-audit/release/red-cliffs-conquest.json.gz` (`packages/web/test/chronicle.test.mjs`), `artifacts/simulation-audit/city-events/guandu-2404.json.gz` (`packages/data/test/catalog.test.mjs`).
  - 모든 요약 문서(`*.md` 70개), 작은 설정/재현 스크립트(`.mjs`, `.sh`, `.patch`, 100 KB 이하 `.json`), 문서에서 직접 링크한 `artifacts/visual-audit/` 및 `artifacts/context-ablation/`.
- **링크 갱신**: 삭제된 3개 원자료 링크([1.12.0](../implementation/1.12.0.md), [1.38.0](../implementation/1.38.0.md), [1.39.0](../implementation/1.39.0.md))를 고정 커밋 `532e198133a639248da4c39dbac2313f4db7f2df` GitHub URL로 연결했다.
- **Git 이력 비용 주의**: 현재 브랜치에서 파일을 삭제해도 과거 Git 커밋 이력의 객체 크기와 전체 clone 용량은 즉시 줄지 않는다. 이력 재작성(`git filter-repo`), force push, 태그 변경은 수행하지 않았다.

## 2. F3: 재발 방지 정책

- `.gitignore`에 `.tmp/`를 추가하고, [MCP 시뮬레이션 스킬](../../.agents/skills/sanguo-simulation-audit/SKILL.md)에 대량 감사 출력(`.json`, `.json.gz`)은 `.tmp/audit/` 등에 저장하고 저장소에는 요약(`.md`)과 필수 테스트 fixture만 추적하도록 명시했다.
- [저장소 계약 테스트](../../test/repo-contracts.test.mjs)에 `artifacts/simulation-audit/` 내 허용된 2개 fixture 외 512 KB 초과 파일 추적을 차단하는 회귀 검사를 추가했다.
