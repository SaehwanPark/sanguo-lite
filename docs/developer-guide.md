# 개발자 및 기술 안내 (Developer & Technical Guide)

이 문서는 **삼국지 라이트(`sanguo-lite`)**의 아키텍처, 로컬 개발·검증 환경, 데스크톱 패키징, MCP 시뮬레이션 서버 연동, 데이터 기반 시나리오·모딩 구조를 다룹니다. 플레이 방법과 게임 규칙은 [GitHub Pages 플레이어 매뉴얼](https://saehwanpark.github.io/sanguo-lite/guide/)을 참고하세요.

---

## 1. 아키텍처 및 기술 스택

시스템은 순수 도메인 코어와 애플리케이션·표현 계층을 엄격히 분리합니다. 계층 경계와 도메인 계약은 [시스템 및 시각 명세서](system-and-visual-specification.md)와 [코딩 원칙](development-principles.md)을 따릅니다.

```text
sanguo-lite/
├── packages/
│   ├── core/       # 순수 TypeScript 도메인 모델, 상태 전이, 시드 RNG, 데이터 검증
│   ├── data/       # 시나리오·장수·도시·특기·이벤트 JSON 및 카탈로그 로더
│   ├── mcp/        # MCP stdio 시뮬레이션·리플레이·감사 하네스
│   └── web/        # Preact + Vite 브라우저 UI, 리플레이 뷰어, 정적 매뉴얼(public/guide/)
├── src-tauri/      # Tauri v2 데스크톱 패키징 (dist/web 임베드)
├── scripts/        # 데이터 검증, 다중 시드 감사, 오디오 정규화·BYOM TUI, CDP 스모크
├── artifacts/      # 시뮬레이션·밸런스 감사 보고서와 재현 리플레이
└── docs/           # 프로젝트 제안서, 시스템/시각 명세, 구현 체크포인트, 크레딧
```

* **Language:** TypeScript (`strict: true`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
* **Core Engine:** Pure Functional State Machine (`stepGame`) + Seeded Deterministic RNG
* **Frontend:** Preact + Vite, SVG 전략 지도 및 전술 헥스 맵, IndexedDB 자동/수동 저장, 브라우저 리플레이 감사 뷰어
* **Desktop:** Tauri v2 (동일한 Vite 산출물 `dist/web`을 패키징)
* **Testing & Audit:** 도메인·세션 단위 테스트, 저장소 계약 검사(`test/repo-contracts.test.mjs`), 다중 시드 MCP 시뮬레이션·밸런스 감사

---

## 2. 로컬 실행 및 검증 명령

Node.js(22 이상 권장)와 npm을 설치한 뒤 저장소 루트에서 실행합니다.

```bash
# 저장소 클론 및 의존성 설치
git clone https://github.com/SaehwanPark/sanguo-lite.git
cd sanguo-lite
npm ci

# 개발 서버 실행 (http://127.0.0.1:4175/, 매뉴얼은 /guide/)
npm run dev

# 배포용 정적 웹 번들 생성 (dist/web/)
npm run build:web

# 정적 웹 번들 미리보기
npm run preview:web
```

### 정적 검사 · 테스트 · 시뮬레이션 감사

```bash
npm run typecheck           # TypeScript 엄격 타입 검사
npm test                    # 코어·데이터·MCP·웹·저장소 계약 테스트
npm run validate:data       # 모든 시나리오의 값 범위·ID·연결 대칭성 검증
npm run audit:simulations   # 다중 시드 MCP 시뮬레이션 감사
npm run audit:release       # 릴리스 기준 통합 검증
npm run audit:diplomacy     # 외교 동역학 감사
npm run audit:advisor-balance # 책사 지력·난이도 밸런스 감사
```

---

## 3. 데스크톱 앱 빌드 (Tauri v2)

Tauri 데스크톱 앱을 개발하거나 패키징하려면 Rust와 플랫폼별 사전 요구 사항([Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/))을 설치해야 합니다. Vite가 정적 웹 번들을 만들고 Tauri가 이를 임베드합니다([Frontend Configuration](https://v2.tauri.app/start/frontend/)).

```bash
# 데스크톱 앱 개발 모드 실행
npm run tauri:dev

# 현재 플랫폼용 데스크톱 설치본 빌드
npm run tauri:build
```

---

## 4. MCP 시뮬레이션 서버 연동

`packages/mcp`는 AI 에이전트와 자동 감사 스크립트가 브라우저 없이 게임을 실행하고 스냅샷·리플레이를 검증할 수 있도록 MCP(Model Context Protocol) stdio 서버를 제공합니다.

```bash
# MCP 시뮬레이션 서버 실행
npm run mcp
```

* MCP 호스트 설정에는 명령 `npm`, 인자 `run mcp`, 작업 디렉터리로 저장소 루트를 지정합니다.
* 프로토콜 응답은 `stdout`을 사용하므로 서버 로그는 `stderr`에 기록됩니다.

---

## 5. 데이터 주도 시나리오 및 모딩 (`packages/data/`)

전역 캠페인과 시나리오 데이터는 엔진 코드와 분리된 외부 JSON 스키마를 따릅니다.

* **전역 캠페인 자산 ([packages/data/campaigns](../packages/data/campaigns)):**
  * `index.json` — 공용 지도·인물·전장·사건과 시나리오 초기 배치를 묶는 카탈로그 인덱스
  * `han-map-v1.json` — 40도시 공용 전략 지도 좌표 및 도로 연결
  * `han-generals-v1.json` — 장수 능력치(무력/지력/매력), 고유 특기(`traitId`), 성향 정의
  * `events-v1.json` — 계절·도시 조건, 가중치, 선택 효과를 정의하는 공용 도시 사건
  * `coalition-realm-190.json`, `guandu-realm-200.json`, `red-cliffs-realm-208.json` — 전역별 초기 세력·도시·장수 배치 및 브리핑
* **국지전 호환 시나리오:** `packages/data/scenarios/guandu-200.json`
* **데이터 무결성 검사:** 시나리오나 JSON 데이터를 수정한 뒤 `npm run validate:data`를 실행해 값 범위, 중복 ID, 참조 무결성, 도시 연결 대칭성을 검증합니다.

---

## 6. 오디오 전처리 및 사용자 지정 음원 (BYOM)

* 기본 번들 BGM(8슬롯) 및 SFX(18슬롯)의 출처와 라이선스, LUFS 정규화 기준, `npm run music:tui` 개인 음원 교체 및 `scripts/prepare-audio.py` 사용법은 [음향·삽화 크레딧](credits.md#전처리-및-사용자-지정-음원byom)을 참고하세요.
* 효과음 기준 레벨 검증은 `python3 scripts/normalize-sfx.py`(FFmpeg 필요)로 수행합니다.
