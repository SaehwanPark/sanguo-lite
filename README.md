# 삼국지 라이트 (SanGuo Lite)

> **코에이 《삼국지 2》에서 영감을 받은 가볍고 직관적인 브라우저 기반 오픈소스 턴제 전략 게임**  
> *A lightweight, zero-friction, data-driven Three Kingdoms turn-based strategy game for the browser.*

---

## ✨ 프로젝트 소개 (Overview)

**삼국지 라이트(`sanguo-lite`)**는 고전 《삼국지 2》의 빠른 템포와 직관적인 전략의 재미를 계승하면서, 현대 웹 환경에 맞게 UX 마찰을 줄이고 데이터 확장성을 극대화한 오픈소스 전략 게임입니다.

* **간결하고 투명한 게임플레이:** 복잡한 미세 조정을 줄이고 내정 위임, 장수별 고유 특기 1종, 명확한 확률·피해량 프리뷰를 제공하여 1턴의 몰입감을 높입니다.
* **텍스트 & 벡터 중심 미니멀 비주얼:** 무거운 그래픽 애셋 대신 깔끔한 타이포그래피와 SVG 기반 **중국 전도(전략 맵)** 및 **전술 헥스(Hex) 맵**으로 전황을 직관적으로 표현합니다.
* **탈착식 데이터 주도(Data-Driven) 구조:** 시나리오, 장수, 도시, 이벤트를 엔진 코드와 분리된 외부 JSON으로 관리하여 누구나 쉽게 밸런스를 수정하거나 커스텀 시나리오를 제작할 수 있습니다.
* **결정론적 함수형 코어 & AI 우선 검증:** 순수 상태 전이(Pure State Transition)와 시드 기반 RNG를 사용합니다. AI 에이전트가 MCP(Model Context Protocol) 시뮬레이션과 브라우저 검증을 수행하며, 사람은 기록을 바탕으로 비동기 감사를 할 수 있습니다.

---

## 🧱 아키텍처 및 기술 스택 (Architecture & Stack)

```text
sanguo-lite/
├── packages/
│   ├── core/       # 순수 TypeScript 도메인 모델, 턴 규칙, 시드 RNG, 스키마 검증기
│   ├── data/       # 탈착식 시나리오(scenarios), 장수(generals), 이벤트(events) JSON
│   ├── mcp/        # AI 자율주도 시뮬레이션 및 로직 검증용 MCP 서버 하네스
│   └── web/        # 브라우저 UI (SVG 중국 전도, 헥스 전술 맵, 로그 뷰어)
└── docs/           # 프로젝트 프로포절 및 시스템/시각 명세서
```

* **Language:** TypeScript (`strict: true`)
* **Core Engine:** Pure Functional State Machine + Seeded Deterministic RNG
* **Frontend:** Lightweight Reactive Web UI + Vector SVG Maps (Desktop packaging ready via Tauri)
* **Testing & Audit:** Unit Tests + MCP Agent Simulation + Replay/Snapshot Audit + Static & Visual Verification

---

## 🚀 시작하기 (Getting Started)

> 현재 초기 설계 단계입니다. 개발 서버는 구현 후에 실행할 수 있습니다.

```bash
# 저장소 클론
git clone https://github.com/SaehwanPark/sanguo-lite.git
cd sanguo-lite

# 의존성 설치 및 개발 서버 실행 (구현 후 활성화)
npm install
npm run dev
```

---

## 🧩 커스텀 시나리오 및 모딩 (Data-Driven Modding)

게임의 모든 시나리오, 장수, 이벤트는 `packages/data/` 내의 JSON 스키마를 따릅니다. 엔진 코드를 수정하지 않고도 새로운 시대 배경이나 가상 시나리오를 추가할 수 있습니다.

* `scenarios.json`: 시작 연도, 세력 배치, 도시 연결성, 초기 자원 및 외교 관계
* `generals.json`: 장수 능력치(무력/지력/매력), 고유 특기(`traitId`), 초기 소속
* `events.json`: 역사적·가상 이벤트 트리거 조건, 선택지 및 상태 변화 효과

---

## 📄 문서 및 라이선스 (Docs & License)

* [마일스톤별 진행 체크리스트](CHECKLIST.md)
* [프로젝트 프로포절](docs/project-proposal.md)
* [시스템 및 시각 명세서](docs/system-and-visual-specification.md)
* [에이전트 안내 및 개발 워크플로](AGENTS.md)

이 프로젝트는 오픈소스 라이선스(MIT 권장)로 배포됩니다. 이슈 제안, 시나리오 데이터 기여, 규칙 밸런스 피드백을 환영합니다.
