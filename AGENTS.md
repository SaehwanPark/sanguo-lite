# 삼국지 라이트 에이전트 안내

브라우저 턴제 전략 게임이다. 문서·PR·이슈는 한국어로 쓴다. 규칙과 계층 경계는 [시스템 및 시각 명세서](docs/system-and-visual-specification.md), 코드 설계는 [코딩 원칙](docs/development-principles.md)을 따른다.

- 완료 전 `npm run typecheck && npm test && npm run validate:data && npm run build:web`을 통과시킨다. 버전 파일 동기화, 변경 이력 절, 구현 체크포인트, 문서 링크, 주석 언어, 코어 순수성은 `test/repo-contracts.test.mjs`가 검사하므로 실패 메시지를 따른다.
- 슬라이스 시작 시 `npm run usage:gate -- <codex|antigravity|cursor> --wait`의 종료 코드(0 진행, 75 일시정지, 1 종료, 2 확인 불가 보고)를 따르고, 열린 GitHub 이슈가 있으면 먼저 처리한다. 최신 `main`에서 브랜치를 만들어 첫 변경을 푸시하고 범위·의도를 적은 Draft PR을 연다. 진척은 커밋·푸시하고 결정과 검증 결과는 PR에 댓글로 남긴다. 필수 체크를 통과하면 Draft를 해제해 직접 병합하고 임시 브랜치를 지운다.
- 사람에게 맡기던 테스트는 AI가 계약 테스트, MCP 리플레이, 브라우저 조작으로 수행하고 증거를 PR에 남긴다. 판단이 필요하면 되돌리기 쉬운 선택과 근거를 기록하고 진행하며, 플레이 감각 같은 주관적 확인만 비동기 후속으로 넘긴다.
- 구현 후 바뀐 규칙·데이터 형식·실행 방법을 README와 명세에 맞춘다. 사용자·기여자에게 보이는 변경만 [변경 이력](CHANGELOG.md)에 쓴다.
- 버전(`VERSION`): 런타임 변화 없음은 유지, 슬라이스·버그 수정은 `c`, 체감되는 경험 변화는 `b`(c=0), 메이저 릴리즈는 `a`(b=c=0)를 올린다. 해당하는 가장 높은 자리만 올린다.
- 아키텍처·핵심 인터페이스 설계, 두 번 이상 반복된 막힘, 보안·동시성 같은 고위험 변경에서만 [consult-advisor](.agents/skills/consult-advisor/SKILL.md)를 쓴다.
