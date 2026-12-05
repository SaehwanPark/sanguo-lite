# 삼국지 라이트 (SanGuo Lite)

> **코에이 《삼국지 2》에서 영감을 받은 가볍고 투명한 브라우저·데스크톱 오픈소스 턴제 전략 게임**
> *A lightweight, deterministic Three Kingdoms turn-based strategy game for the browser and desktop.*

**[웹에서 바로 플레이](https://saehwanpark.github.io/sanguo-lite/)** · **[플레이어 매뉴얼 & 가이드](https://saehwanpark.github.io/sanguo-lite/guide/)** · **[Windows·macOS 설치본](https://github.com/SaehwanPark/sanguo-lite/releases/latest)**

---

## ✨ 이 프로젝트는 무엇인가요?

**삼국지 라이트(`sanguo-lite`)**는 고전 《삼국지 2》의 빠른 호흡과 직관적인 전략의 재미를 계승하면서, 웹 브라우저와 데스크톱 앱에서 계정·서버 연결 없이 곧바로 즐길 수 있도록 만든 한국어 오픈소스 턴제 전략 게임입니다.

* **3대 전역 캠페인 + 국지전:** 190년 **반동탁 연합**, 200년 **관도 대치**, 208년 **적벽 전야**(각 40도시·군주 5명·장수 132명)와 8도시 입문 시나리오 **관도 국지전**을 제공합니다.
* **SVG 전략 지도 & 전술 헥스 맵:** 복잡한 3D 연출 대신 한눈에 들어오는 텍스트·벡터 기반 지도 위에서 세력 판도, 보급 도로, 지형 효과, 부대 상태를 직관적으로 읽습니다.
* **플레이어 매뉴얼 분리:** 조작법, 책사 위임, 행동력(AP), 보급·창고 한도, 외교·전투 상세 규칙은 **[GitHub Pages 플레이어 매뉴얼](https://saehwanpark.github.io/sanguo-lite/guide/)**에서 검색과 목차와 함께 확인할 수 있습니다.

---

## 🧭 설계 원리와 철학

이 프로젝트는 단순히 고전 게임을 복각하는 데 그치지 않고, **왜 재미있는지 설명할 수 있고 언제든 똑같이 재현할 수 있는 전략 엔진**을 목표로 설계되었습니다.

1. **군주의 결단, 책사의 실행**
   도시 수가 늘어도 매달 반복적인 내정 클릭에 매몰되지 않도록, 책사에게 일상을 위임하고 군주는 **국정 방침**과 **국운 결재**(대규모 출진·적 본거지 공략·휴전 대안 비교·포로 처우·결전 지휘)에 집중하도록 설계했습니다. 물론 언제든 직접 조종(친정)으로 전환할 수 있습니다.
2. **설명 가능한 규칙과 투명한 프리뷰**
   승패와 피해가 블랙박스로 처리되지 않습니다. 출진·교섭·등용·전투의 예상 결과와 이유 태그를 사전에 공개하며, 책사의 지력이 높을수록 수읽기 깊이와 보고의 정밀도가 높아집니다.
3. **경제·군사·지정학 모델링의 균형**
   단순 난수 대신 **란체스터 교전 지수**, **볼딩의 힘의 손실 기울기**(본거지 거리 및 원정 보급 부담), **내정 수확 체감**, **군량 창고 한도**, **세력 평판과 반패권 동맹** 같은 원리를 가벼운 수치로 녹여 전략적 선택의 무게를 만듭니다.
4. **순수 함수형 코어와 결정론적 재현성**
   도메인 코어(`packages/core`)는 시간·전역 난수·네트워크·저장소 I/O에서 완전히 분리된 순수 상태 전이(`stepGame`)로 동작합니다. 같은 시드와 명령 열이면 브라우저, 데스크톱 앱, 헤드리스 시뮬레이션, 리플레이 감사 어디서나 100% 동일한 결과를 재현합니다.
5. **탈착식 데이터 주도(Data-Driven) 구조**
   지도, 장수, 시나리오 초기 배치, 전장, 도시 사건을 엔진 코드와 분리된 외부 JSON으로 관리해 코드 수정 없이 시나리오와 밸런스를 확장할 수 있습니다.
6. **AI 우선 검증과 자립형 오프라인 플레이**
   단위 계약 테스트, 다중 시드 MCP 시뮬레이션, 밸런스 캘리브레이션, 브라우저 E2E 스모크 테스트로 규칙 회귀를 방어합니다. 모든 오디오·삽화·저장(IndexedDB)은 로컬 번들에 포함되어 계정이나 외부 서버 없이 완결됩니다.

---

## 🚀 시작하기 (Getting Started)

웹으로 바로 플레이하거나 설치본을 내려받는 것 외에, 로컬에서 직접 실행하고 검증할 수 있습니다.

```bash
git clone https://github.com/SaehwanPark/sanguo-lite.git
cd sanguo-lite
npm ci
npm run dev
```

실행 후 `http://127.0.0.1:4175/`에서 게임을, `http://127.0.0.1:4175/guide/`에서 플레이어 매뉴얼을 열 수 있습니다.

아키텍처 구조, 테스트·시뮬레이션 감사(`typecheck`, `test`, `validate:data`, `audit:*`), Tauri 데스크톱 빌드, MCP 서버 연동 및 데이터 모딩 안내는 **[개발자 및 기술 안내](docs/developer-guide.md)**에 정리되어 있습니다.

---

## 📄 문서 · 크레딧 · 라이선스

| 구분 | 문서 |
| --- | --- |
| 플레이 안내 | [플레이어 매뉴얼 & 가이드 (GitHub Pages)](https://saehwanpark.github.io/sanguo-lite/guide/) |
| 기술 · 기여 | [개발자 및 기술 안내](docs/developer-guide.md) · [코딩 원칙](docs/development-principles.md) · [에이전트 안내](AGENTS.md) |
| 설계 · 명세 | [프로젝트 제안서](docs/project-proposal.md) · [시스템 및 시각 명세서](docs/system-and-visual-specification.md) · [전역 캠페인 구현 준비](docs/campaign-production-plan.md) |
| 이력 · 현황 | [버전별 변경 이력](CHANGELOG.md) · [현재 구현 명세와 체크포인트](docs/implementation/README.md) · [마일스톤 체크리스트](CHECKLIST.md) |
| 음향 · 출처 | [음향·삽화·역사 자료 크레딧 (BYOM 안내 포함)](docs/credits.md) · [1.0 검증과 통일 리플레이](artifacts/simulation-audit/release/README.md) |

이 프로젝트는 [MIT 라이선스](LICENSE)로 배포됩니다. 이슈 제안, 시나리오 데이터 기여, 규칙 밸런스 피드백을 환영합니다.
