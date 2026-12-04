# 삼국지 라이트 (SanGuo Lite)

> **코에이 《삼국지 2》에서 영감을 받은 가볍고 직관적인 브라우저·데스크톱 오픈소스 턴제 전략 게임**
> *A lightweight, data-driven Three Kingdoms turn-based strategy game for the browser and desktop.*

---

책사는 가능한 다음 명령을 추천하며, 지력이 높을수록 수치와 판단 근거를 자세히 알려 줍니다. CC-BY-4.0/CC0 기본 배경 음악·효과음 출처와 개인 음원(BYOM) 지정 방법은 [음향·삽화 크레딧](docs/credits.md#음악과-효과음)에서 확인할 수 있습니다.

**[웹에서 바로 플레이](https://saehwanpark.github.io/sanguo-lite/)** · **[Windows x64·macOS Apple Silicon 설치본](https://github.com/SaehwanPark/sanguo-lite/releases/latest)**

## ✨ 프로젝트 소개 (Overview)

**삼국지 라이트(`sanguo-lite`)**는 고전 《삼국지 2》의 빠른 템포와 직관적인 전략의 재미를 계승하면서, 웹과 데스크톱에서 바로 시작할 수 있고 시나리오 데이터를 확장할 수 있는 오픈소스 전략 게임입니다.

* **간결하고 투명한 게임플레이:** 도시별 행동, 내정 위임, 장수별 고유 특기 1종, 확률·피해량 프리뷰를 제공합니다.
* **텍스트 & 벡터 중심 미니멀 비주얼:** SVG 기반 **전략 지도** 및 **전술 헥스(Hex) 맵**에서 도시와 부대를 선택합니다.
* **탈착식 데이터 주도(Data-Driven) 구조:** 시나리오, 장수, 도시, 이벤트를 엔진 코드와 분리된 외부 JSON으로 관리합니다.
* **결정론적 함수형 코어 & AI 우선 검증:** 순수 상태 전이와 시드 기반 RNG, MCP 시뮬레이션, 리플레이 감사와 브라우저 검증을 사용합니다.

타이틀에서 190년 2월 **반동탁 연합**, 200년 1월 **관도 대치**, 208년 9월 **적벽 전야**를 선택하세요. 각 전역에서 40도시와 군주 5명, 장수 132명의 초기 배치를 제공합니다. **관도 국지전**은 8도시에서 조조와 원소가 맞붙는 짧은 시나리오입니다. [캠페인 설계와 구현 준비](docs/campaign-production-plan.md)

처음이라면 **관도 대치 → 조조군 → 보통**을 골라 보세요. 첫 달 안내에서 책사 위임이나 직접 조종을 선택합니다. 책사 위임을 시작하면 내정·인사·외교·출진을 자동으로 진행합니다. 상단의 자동 진행 버튼이나 **Space**로 멈추거나 다시 진행하고, 설정에서 속도를 바꾸세요. 책사의 행동은 지도와 전황 기록에 나타나며, 3개월마다 분기 보고를 볼 수 있습니다. 적 본거지 공격과 12,000명 이상 출진은 항상 승인을 기다립니다. 중요한 외교·인재 결정과 선택형 사건에서도 진행이 멈출 수 있습니다. 결재에서 각 선택의 근거와 결과를 보고, 월 결산에서 징병·개발·외교에 쓴 금과 출진 결과를 확인하세요. 일반 전투는 관전하고, 결전은 직접 지휘하거나 자동 해결할 수 있습니다.

책사는 우측 패널에서 교체하거나 해임할 수 있습니다. 친정에서는 도시별로 5 행동력을 써서 직접 명령을 내리세요. **이번 달 마치기**는 남은 행동력을 넘기고, **위임 마감**은 남은 행동력에 내정·훈련·징병 명령을 배분합니다. 전술 전장에서는 적에게 포인터나 키보드 초점을 옮겨 피해, 반격, 훈련 보정을 확인할 수 있습니다.

브라우저는 명령마다 진행을 자동 저장합니다. 타이틀의 **이어하기**로 마지막 확정 위치를 열거나 수동 슬롯 세 개에서 이전 지점으로 돌아갈 수 있습니다. 게임 중 **타이틀·저장**은 전략 화면, 직접 지휘하는 전술 화면, 사건 선택창에서 열 수 있습니다. 직접 방어가 끝났다면 **월 마감 이어가기**를 선택해 남은 상대 행동과 결산을 진행하세요.

전역 캠페인의 **전황**에서는 접경·미보급·위임 도시를 골라 보고, 여러 도시의 위임 정책을 함께 바꿀 수 있습니다. 본거지로 이어지는 아군 도로를 확인하고 도시 명령에서 인접 거점으로 장수를 보낼 수 있습니다.

내정과 외교 지도에서 현재 차례의 세력은 실선 테두리로, 선택 도시와 사건·교섭·전투가 발생한 도시는 이중 테두리와 기호로 표시됩니다. 외교 지도에서 상대 도시를 선택하면 그 세력의 교섭 정보를 확인할 수 있습니다.

신규 전역에서 영토 내 재야 인재가 나타나면 지도에 **人** 배지가 뜨고 책사가 알립니다. 도시나 브리핑에서 후보를 열고 사신과 초빙 조건을 고르면 예상 성공률을 볼 수 있습니다. 등용은 금과 도시·사신의 이번 달 행동을 사용합니다.

계절과 도시 상태에 따라 전역에 선택형 사건이 발생합니다. 선택창 옆 지도에서 해당 도시를 찾고 각 선택지 아래의 금·군량·민충성·상업 변화를 비교하세요. 선택 결과는 전황 기록에 남습니다.

전역 전투는 장수 세 명까지 편성하며 평야·산지·도하·성채를 사용합니다. 편성을 확인한 뒤 직접 지휘하거나 자동으로 해결하세요. 공격군이 자기 차례를 마칠 때 점령 목표를 차지하고 수비 차례가 끝날 때까지 지키면 도시를 점령합니다. 수비군이 12라운드까지 본성을 지키면 도시를 유지합니다. 소모전이 적용되는 전역에서는 수비 병력이 15% 이상 줄고 공격군 잔병이 수비군의 1.15배 이상이면 12라운드 종료 시에도 도시가 함락됩니다. 책사가 권하는 진격 칸에는 화살표가 붙습니다. 지도에서 지형과 화계 피격, 부대의 준비·행동 완료·혼란을 확인하고 타일이나 부대에 마우스를 올리거나 포커스를 주면 이동 비용과 지형 효과를 읽을 수 있습니다.

**설정**에서 배경 음악·효과음을 각각 조절하고 현재 활성 배경음·출처를 확인하며 턴 속도나 움직임 줄이기를 적용할 수 있습니다. 상대 차례의 일시 정지는 다음 자동 명령 전에 적용되며 건너뛰기는 현재 차례의 연출 대기를 줄입니다. 개인 소장 음원(`.mp3`/`.ogg`/`.wav`)을 슬롯별로 교체하려면 `npm run music:tui`를 실행하세요. [음향·삽화 크레딧](docs/credits.md)

저장은 사용한 브라우저나 데스크톱 앱에 남습니다. 완료 화면이나 리플레이 보기에서 기록을 JSON으로 내려받을 수 있습니다. 공개 설치본에는 배포자 인증서 서명과 macOS 공증이 없어 운영체제가 첫 실행에 경고를 표시할 수 있습니다. 배포 페이지에서 설치본과 SHA-256을 확인할 수 있습니다. [1.0 검증과 통일 리플레이](artifacts/simulation-audit/release/README.md)

---

## 🧱 아키텍처 및 기술 스택 (Architecture & Stack)

```text
sanguo-lite/
├── packages/
│   ├── core/       # 순수 TypeScript 도메인 모델, 상태 전이, 시드 RNG, 데이터 검증
│   ├── data/       # 시나리오·장수·도시·특기·이벤트 JSON
│   ├── mcp/        # MCP stdio 시뮬레이션·리플레이·감사 하네스
│   └── web/        # Preact 브라우저 UI와 리플레이 세션
├── src-tauri/      # Tauri v2 데스크톱 패키징
├── artifacts/      # 시뮬레이션 감사 보고서와 재현 리플레이
└── docs/           # 프로젝트 프로포절 및 시스템/시각 명세서
```

* **Language:** TypeScript (`strict: true`)
* **Core Engine:** Pure Functional State Machine + Seeded Deterministic RNG
* **Frontend:** Preact + Vite, SVG strategy and tactical maps, browser replay viewer
* **Desktop:** Tauri v2 app that packages the same Vite frontend
* **Testing & Audit:** Domain and browser-session tests, 16-session MCP replay audit, scenario checks, and viewport interaction checks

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
npm run audit:simulations
npm run audit:release

# MCP 시뮬레이션 서버 실행 (클라이언트가 stdio로 연결)
npm run mcp
```

브라우저에서 플레이하려면 개발 서버를 실행하고 `http://127.0.0.1:4175/`를 엽니다. 배포용 정적 파일은 `npm run build:web`로 `dist/web/`에 생성합니다.

```bash
npm run dev
```

Tauri 데스크톱 앱을 개발하거나 패키징하려면 Rust와 플랫폼별 의존성이 필요합니다. [Tauri 공식 사전 요구 사항](https://v2.tauri.app/start/prerequisites/)을 설치한 뒤 실행합니다. Vite는 정적 웹 앱으로 번들링되며, Tauri의 설정에서 개발 서버 주소와 임베드할 산출물 경로를 지정합니다([프론트엔드 설정](https://v2.tauri.app/start/frontend/)).

```bash
# 데스크톱 앱을 개발 모드로 열기
npm run tauri:dev

# 현재 플랫폼용 데스크톱 패키지 만들기
npm run tauri:build
```

MCP 호스트에는 명령 `npm`, 인자 `run mcp`, 작업 디렉터리 저장소 루트를 지정합니다. 프로토콜 응답은 stdout을 사용하므로 서버 로그는 stderr에 기록됩니다.

---

## 🧩 커스텀 시나리오 및 모딩 (Data-Driven Modding)

시나리오, 장수, 도시, 특기, 이벤트는 `packages/data/`의 JSON 스키마를 따릅니다. 현재 대표 데이터는 `packages/data/scenarios/guandu-200.json`이며, 엔진 코드를 수정하지 않고 새 시나리오를 추가할 수 있습니다.

* 공용 지도·장수 정의와 시나리오 배치 및 카탈로그 인덱스. 브라우저와 MCP에 같은 캠페인을 제공한다. [캠페인 데이터](packages/data/campaigns)
* 장수: 능력치(무력/지력/매력), 고유 특기(`traitId`), 초기 소속 및 위치
* **이벤트**는 시나리오 사건의 발동 조건과 선택 효과를 관리합니다. 전역 공용 도시 사건은 `packages/data/campaigns/events-v1.json`에서 계절·도시 조건, 가중치와 선택 효과를 정의합니다.
* `npm run validate:data`: 모든 시나리오의 값 범위와 참조 무결성을 검사

---

## 📄 문서 및 라이선스 (Docs & License)

* [버전별 변경 이력](CHANGELOG.md)
* [현재 구현 명세와 체크포인트](docs/implementation/README.md)
* [마일스톤별 진행 체크리스트](CHECKLIST.md)
* [프로젝트 제안서](docs/project-proposal.md)
* [전역 캠페인 구현 준비](docs/campaign-production-plan.md)
* [시스템 및 시각 명세서](docs/system-and-visual-specification.md)
* [에이전트 안내 및 개발 워크플로](AGENTS.md)

이 프로젝트는 오픈소스 라이선스(MIT 권장)로 배포됩니다. 이슈 제안, 시나리오 데이터 기여, 규칙 밸런스 피드백을 환영합니다.
