# 삼국지 라이트 에이전트 안내

삼국지 라이트는 브라우저 턴제 전략 게임이다. 제품 범위는 [프로젝트 제안서](docs/project-proposal.md), 규칙과 계층 경계는 [시스템 및 시각 명세서](docs/system-and-visual-specification.md), 전역 캠페인 구현 순서는 [구현 준비 문서](docs/campaign-production-plan.md)를 기준으로 삼는다.

- 의사소통, 프로젝트 문서와 GitHub 논의는 기본 한국어로 작성한다. 코드 주석과 닥스트링은 영어로 작성한다.
- 코드를 설계하거나 수정할 때는 [코딩 원칙](docs/development-principles.md)을 따른다.
- 구현·수정 슬라이스를 시작하기 전에 [슬라이스 운영 스킬](.agents/skills/sanguo-slice-workflow/SKILL.md)을 읽고 사용량과 열린 이슈부터 확인한다.
- [AI 검증을 우선](.agents/skills/sanguo-slice-workflow/SKILL.md#ai-검증과-비동기-감사)한다. 사람의 테스트·감사는 비동기 후속 작업으로 남기고, 판단이 필요하면 근거 있는 가정을 기록하며 진행한다. UI를 직접 변경하지 않는 코어·AI·감사 슬라이스는 [게임 경험 평가 원칙](.agents/skills/sanguo-game-experience/SKILL.md#4-슬라이스-적용과-검증-범위)에 따라 프로젝트 MCP와 headless CLI·필수 CI로 검증한다(UI 변경 시에는 기존 UI 시각 검증 규칙을 그대로 적용).
- 도메인 작업에는 관련 스킬을 읽는다. [게임 경험 평가 원칙](.agents/skills/sanguo-game-experience/SKILL.md) · [게임 규칙과 시나리오 데이터](.agents/skills/sanguo-game-rules/SKILL.md) · [MCP 시뮬레이션과 리플레이](.agents/skills/sanguo-simulation-audit/SKILL.md) · [웹 UI와 시각 검증](.agents/skills/sanguo-game-ui/SKILL.md)
- 버전 변경과 함께 사용자·기여자에게 의미 있는 내용을 [변경 이력](CHANGELOG.md)의 `[Unreleased]`에 기록한다. 버전을 확정할 때 해당 항목을 버전별 섹션으로 옮기고, `VERSION`을 기준으로 `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`의 프로젝트 버전을 모두 일치시킨다. 내부 정리만으로 사용자에게 보이는 영향이 없으면 변경 이력에 넣지 않는다.
- 버전 확정 또는 구현 체크포인트를 남길 때는 [구현 명세 목록](docs/implementation/README.md)에 코드 커밋, 구현 계약과 검증 근거를 추가한다.

## 조언자 위임

- 아키텍처·DB 스키마·핵심 인터페이스 설계, 같은 오류나 막힘이 두 번 이상 반복되는 경우, 보안·동시성 등 고위험 로직 변경 시에만 [consult-advisor](.agents/skills/consult-advisor/SKILL.md)를 열고 호출 조건을 확인한다.
- 단순 문법, 오타, 단순 리팩토링, 파일 검색은 위임하지 않는다. 전체 파일과 채팅 기록은 전달하지 않는다. 저장소 작업과 `docs/advice/` 기록은 작업자가 전담한다.
