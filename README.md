# 삼국지 라이트 (SanGuo Lite)

> **코에이 《삼국지 2》에서 영감을 받은 가볍고 직관적인 브라우저 기반 오픈소스 턴제 전략 게임**  
> *A lightweight, zero-friction, data-driven Three Kingdoms turn-based strategy game for the browser.*

---

## ✨ 프로젝트 소개 (Overview)

**삼국지 라이트(`sanguo-lite`)**는 고전 《삼국지 2》의 빠른 템포와 직관적인 전략의 재미를 계승하면서, 현대 웹 환경에 맞게 UX 마찰을 줄이고 데이터 확장성을 높이는 오픈소스 전략 게임입니다.

* **간결하고 투명한 게임플레이:** 도시별 행동, 내정 위임, 장수별 고유 특기 1종, 확률·피해량 프리뷰를 단계적으로 구현합니다.
* **텍스트 & 벡터 중심 미니멀 비주얼:** SVG 기반 **중국 전도(전략 맵)** 및 **전술 헥스(Hex) 맵**을 구현할 예정입니다.
* **탈착식 데이터 주도(Data-Driven) 구조:** 시나리오, 장수, 도시, 이벤트를 엔진 코드와 분리된 외부 JSON으로 관리합니다.
* **결정론적 함수형 코어 & AI 우선 검증:** 순수 상태 전이와 시드 기반 RNG를 사용하고, MCP 시뮬레이션과 브라우저 검증을 프로젝트 완료 단계에 추가합니다.

M1 도메인 코어와 M2 MCP 리플레이 하네스를 완료했고, M3 내정·위임·인사·외교·헥스 전투·AI·보급 결산·조건 이벤트 및 대표 명령 열의 리플레이 감사를 통과했습니다. PR 병합 후 M4 브라우저 화면과 M5 다중 시드 검증·Tauri 패키징을 진행합니다. 현재 완료된 범위와 검증 결과는 [체크리스트](CHECKLIST.md)에서 확인할 수 있습니다.

---

## 🧱 아키텍처 및 기술 스택 (Architecture & Stack)

```text
sanguo-lite/
├── packages/
│   ├── core/       # 순수 TypeScript 도메인 모델, 상태 전이, 시드 RNG, 데이터 검증
│   ├── data/       # 시나리오·장수·도시·특기·이벤트 JSON
│   ├── mcp/        # MCP stdio 시뮬레이션·리플레이·감사 하네스
│   └── web/        # M4에서 추가할 브라우저 UI
└── docs/           # 프로젝트 프로포절 및 시스템/시각 명세서
```

* **Language:** TypeScript (`strict: true`)
* **Core Engine:** Pure Functional State Machine + Seeded Deterministic RNG
* **Frontend:** M4 planned — lightweight reactive UI + vector SVG maps
* **Testing & Audit:** Domain contract tests, automatic faction turns, MCP replay audit, and JSON checks are available; visual verification is planned

---

## 🚀 시작하기 (Getting Started)

도메인 코어와 시나리오 데이터 검증을 실행하려면 Node.js와 npm을 설치한 뒤 저장소 루트에서 실행합니다.

```bash
# 저장소 클론
git clone https://github.com/SaehwanPark/sanguo-lite.git
cd sanguo-lite

# 의존성 설치
npm ci

# 정적 타입 검사와 도메인 계약 검증
npm run typecheck
npm test
npm run validate:data

# MCP 시뮬레이션 서버 실행 (클라이언트가 stdio로 연결)
npm run mcp
```

MCP 호스트에는 명령 `npm`, 인자 `run mcp`, 작업 디렉터리 저장소 루트를 지정합니다. 프로토콜 응답은 stdout을 사용하므로 서버 로그는 stderr에 기록됩니다.

---

## 🧩 커스텀 시나리오 및 모딩 (Data-Driven Modding)

시나리오, 장수, 도시, 특기, 이벤트는 `packages/data/`의 JSON 스키마를 따릅니다. 현재 대표 데이터는 `packages/data/scenarios/guandu-200.json`이며, 엔진 코드를 수정하지 않고 새 시나리오를 추가할 수 있습니다.

* 시나리오 JSON: 시작 연월, 세력·도시·장수·특기·외교·이벤트 정의
* 장수: 능력치(무력/지력/매력), 고유 특기(`traitId`), 초기 소속 및 위치
* 이벤트: 발동 조건, 선택지 및 상태 변화 효과
* `npm run validate:data`: 모든 시나리오의 값 범위와 참조 무결성을 검사

---

## 📄 문서 및 라이선스 (Docs & License)

* [마일스톤별 진행 체크리스트](CHECKLIST.md)
* [프로젝트 프로포절](docs/project-proposal.md)
* [시스템 및 시각 명세서](docs/system-and-visual-specification.md)
* [에이전트 안내 및 개발 워크플로](AGENTS.md)

이 프로젝트는 오픈소스 라이선스(MIT 권장)로 배포됩니다. 이슈 제안, 시나리오 데이터 기여, 규칙 밸런스 피드백을 환영합니다.
